// SPDX-License-Identifier: GPL-3.0-or-later
// Instalador de PKG do Nimbo. Baseado em native/ps5/payloads/pkg_installer.c do PS5 React
// (half144 e colaboradores, GPL-3.0-or-later; ver LICENSE-ATTRIBUTION do SDK).
//
// Substitui o pkg-installer.elf do SDK no pacote (app.json "payloads", mesmo nome), e o
// Packages.install continua mandando este ao carregador 127.0.0.1:9021, com o mesmo protocolo:
//   pedido: "PKI1", caminho do pacote, nome mostrado na tela inicial (uma linha cada)
//   resposta: "ready", "started <content ID>", "p <bytes> <total> <status>" a cada 1 s, "ok" ou
//             "fail <código em 8 hex> <motivo>"
//
// Diferenças do original:
//   - aceita PKG de PS4 (\x7FCNT) e de PS5 com qualquer cabeçalho \x7F?IH (FIH, LIH...). O PS5
//     entra sem content ID, como no ps5-ezremote-dpi; o ID só serve para acompanhar o andamento
//     e vem do cabeçalho CNT interno (offset em 0x58) ou, sem ele, do nome do arquivo.
//   - lê com lseek+read (o pread falhava em alguns pacotes no USB).
//   - arquivo desconhecido: o motivo traz os primeiros bytes em hex, para diagnóstico.
#include <ctype.h>
#include <signal.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <ps5/kernel.h>

int sceUserServiceInitialize(void*);
int sceKernelLoadStartModule(const char*, size_t, const void*, unsigned, void*, int*);

// ABI como o console lê. Ele lê oito bytes depois de icon_url: qualquer coisa diferente de zero ali
// faz o pacote ser tratado como patch e recusado (0x80B2116F na 13.60), por isso o bloco é zerado.
typedef struct {
  const char *uri, *ex_uri, *playgo_scenario_id, *content_id, *content_name, *icon_url;
  uint64_t tail[8];
} MetaInfo;
typedef struct { char content_id[48]; int type; int platform; } PkgInfo;
typedef struct { char languages[30][8]; char scenario_ids[64][3]; char content_ids[64][48]; char unknown[6480]; } PlayGoInfo;
typedef struct { int32_t code, version; char description[512]; char type[9]; } ErrorInfo;
typedef struct {
  char status[16]; char src_type[8]; uint32_t remain_time;
  uint64_t downloaded, initial_chunk, total; uint32_t promote_progress;
  ErrorInfo error; int32_t local_copy_percent; _Bool copy_only;
  char reserved[256];
} InstallStatus;

// Um payload que importa a biblioteca de instalação não inicia a partir da 12.70: ela é carregada
// pelo caminho e as funções são procuradas.
static int (*initialize)(void);
static int (*install)(MetaInfo*, PkgInfo*, PlayGoInfo*);
static int (*install_status)(const char*, InstallStatus*);

static int load(void) {
  const int handle = sceKernelLoadStartModule("/system/common/lib/libSceAppInstUtil.sprx", 0, NULL, 0, NULL, NULL);
  if (handle < 0) return handle;
  initialize = (int (*)(void))kernel_dynlib_dlsym(getpid(), (uint32_t)handle, "sceAppInstUtilInitialize");
  install = (int (*)(MetaInfo*, PkgInfo*, PlayGoInfo*))kernel_dynlib_dlsym(getpid(), (uint32_t)handle, "sceAppInstUtilInstallByPackage");
  install_status = (int (*)(const char*, InstallStatus*))kernel_dynlib_dlsym(getpid(), (uint32_t)handle, "sceAppInstUtilGetInstallStatus");
  return initialize && install && install_status ? 0 : -1;
}

// 10 KiB de estado do PlayGo, fora da pilha.
static PlayGoInfo playgo;

static void say(const char* line) {
  size_t size = strlen(line);
  while (size) {
    ssize_t count = write(STDOUT_FILENO, line, size);
    if (count <= 0) return;
    line += count; size -= (size_t)count;
  }
}

static int read_line(char* line, size_t capacity) {
  size_t length = 0;
  for (;;) {
    char byte;
    if (read(STDIN_FILENO, &byte, 1) != 1) return 0;
    if (byte == '\n') { line[length] = 0; return 1; }
    if (length + 1 >= capacity) return 0;
    line[length++] = byte;
  }
}

static int fail(unsigned code, const char* reason) {
  char line[640];
  snprintf(line, sizeof line, "fail %08x %s\n", code, reason);
  say(line);
  return 1;
}

// Roda com todos os direitos: só instala um .pkg ou .fpkg com caminho simples dentro de um disco.
static int allowed(const char* path) {
  const size_t length = strlen(path);
  return (!strncmp(path, "/data/", 6) || !strncmp(path, "/mnt/usb", 8) || !strncmp(path, "/mnt/ext", 8))
    && ((length > 4 && !strcmp(path + length - 4, ".pkg")) || (length > 5 && !strcmp(path + length - 5, ".fpkg")))
    && !strstr(path, "/../") && !strstr(path, "//");
}

// Lê `size` bytes a partir de `offset`; devolve quantos leu.
static ssize_t read_at(int file, void* out, size_t size, uint64_t offset) {
  if (lseek(file, (off_t)offset, SEEK_SET) != (off_t)offset) return -1;
  size_t done = 0;
  while (done < size) {
    ssize_t got = read(file, (char*)out + done, size - done);
    if (got <= 0) break;
    done += (size_t)got;
  }
  return (ssize_t)done;
}

// Content ID no padrão XX0000-XXXX00000_00-XXXXXXXXXXXXXXXX (36 caracteres).
static int content_id_at(const char* s) {
  for (int i = 0; i < 36; ++i) {
    const char c = s[i];
    if (i == 6 || i == 19) { if (c != '-') return 0; }
    else if (i == 16) { if (c != '_') return 0; }
    else if (!isalnum((unsigned char)c)) return 0;
  }
  return 1;
}

static void content_id_from_name(const char* path, char out[37]) {
  out[0] = 0;
  const char* base = strrchr(path, '/');
  base = base ? base + 1 : path;
  for (const char* p = base; strlen(p) >= 36; ++p) {
    if (content_id_at(p)) { memcpy(out, p, 36); out[36] = 0; return; }
  }
}

// ---------- andamento ----------
// PKI1 (um pacote, o Packages.install do SDK): responde pelo socket, como antes.
// PKI2 (lista, o Nimbo): cada pacote tem um arquivo de status, regravado a cada segundo, numa linha:
//   "<estado> <bytes> <total> <código hex> <etapa do console>|<content ID>|<motivo>"
// estado: wait (na fila do instalador), run, ok, fail. O Nimbo lê esses arquivos: assim a instalação
// segue (e é acompanhada) mesmo com o app fechado, e reabrir não manda instalar de novo.
static const char* status_file = NULL;

static void put(const char* state, uint64_t done, uint64_t total, unsigned code, const char* step, const char* cid, const char* reason) {
  if (!status_file) return;
  char line[900], tmp[600];
  snprintf(line, sizeof line, "%s %llu %llu %08x %s|%s|%s\n", state, (unsigned long long)done, (unsigned long long)total, code,
           step && step[0] ? step : "-", cid ? cid : "", reason ? reason : "");
  snprintf(tmp, sizeof tmp, "%s.tmp", status_file);
  const int f = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0666);
  if (f < 0) return;
  (void)!write(f, line, strlen(line));
  close(f);
  rename(tmp, status_file);
}

static int failed(unsigned code, const char* reason, const char* cid) {
  if (status_file) { put("fail", 0, 0, code, "-", cid, reason); return 1; }
  return fail(code, reason);
}

static int loaded = 0;

// Instala um pacote e acompanha até o fim. 0 = jogável.
static int install_one(const char* path, const char* name) {
  char line[640];
  if (!allowed(path)) return failed(0, "The package path is not allowed.", "");

  // PS4: começa com \x7FCNT e traz o content ID em 0x40.
  // PS5: começa com \x7F?IH (FIH, LIH...); o FIH guarda em 0x58 (little-endian) o offset de um CNT interno.
  unsigned char head[0x100];
  memset(head, 0, sizeof head);
  const int file = open(path, O_RDONLY);
  if (file < 0) return failed(0, "The package could not be opened.", "");
  const ssize_t got = read_at(file, head, sizeof head, 0);
  char content_id[37] = {0};
  int ps5 = 0;
  if (got >= 0x64 && !memcmp(head, "\x7F" "CNT", 4)) {
    memcpy(content_id, head + 0x40, 36);
  } else if (got >= 0x60 && head[0] == 0x7F && head[2] == 'I' && head[3] == 'H') {
    ps5 = 1;
    uint64_t offset = 0;
    for (int i = 7; i >= 0; --i) offset = offset << 8 | head[0x58 + i];
    unsigned char inner[0x64];
    if (offset >= sizeof head && offset < ((uint64_t)1 << 40) &&
        read_at(file, inner, sizeof inner, offset) == (ssize_t)sizeof inner && !memcmp(inner, "\x7F" "CNT", 4))
      memcpy(content_id, inner + 0x40, 36);
  } else {
    close(file);
    char reason[160];
    int n = snprintf(reason, sizeof reason, "The file is not a PS4 or PS5 package (header");
    for (int i = 0; i < 8 && i < got && n < (int)sizeof reason - 4; ++i) n += snprintf(reason + n, sizeof reason - (size_t)n, " %02x", head[i]);
    snprintf(reason + n, sizeof reason - (size_t)n, ").");
    return failed(0, reason, "");
  }
  close(file);
  content_id[36] = 0;
  if (!content_id_at(content_id)) content_id_from_name(path, content_id);
  if (!status_file) say("ready\n");
  put("run", 0, 0, 0, "starting", content_id, "");

  int result;
  if (!loaded) {
    (void)sceUserServiceInitialize(NULL);
    if ((result = load())) return failed((unsigned)result, "The install library could not be loaded.", content_id);
    if ((result = initialize())) return failed((unsigned)result, "The install service did not start.", content_id);
    loaded = 1;
  }

  // O serviço lê pacotes do SSD interno pela visão /user do /data.
  char uri[1100];
  snprintf(uri, sizeof uri, strncmp(path, "/data/", 6) ? "%s" : "/user%s", path);
  MetaInfo meta;
  memset(&meta, 0, sizeof meta);
  meta.uri = uri; meta.ex_uri = ""; meta.playgo_scenario_id = ""; meta.content_id = ps5 ? "" : content_id;
  meta.content_name = name; meta.icon_url = "";
  PkgInfo info;
  memset(&info, 0, sizeof info);
  if ((result = install(&meta, &info, &playgo))) return failed((unsigned)result, "The console refused the package.", content_id);
  info.content_id[sizeof info.content_id - 1] = 0;
  const char* installing = info.content_id[0] ? info.content_id : content_id;
  snprintf(line, sizeof line, "started %s\n", installing);
  if (!status_file) say(line);

  // O console instala em segundo plano; o status diz a etapa até ficar jogável. Status ilegível
  // depois de todos os bytes copiados = instalação terminou e saiu da fila.
  int unreadable = 0, idle = 0;
  uint64_t done = 0, total = 0;
  for (;;) {
    sleep(1);
    InstallStatus status;
    memset(&status, 0, sizeof status);
    if (!installing[0] || (result = install_status(installing, &status))) {
      put("run", done, total, 0, "checking", installing, "");
      if (++unreadable >= 10) {
        if (!installing[0] || (total && done >= total)) { put("ok", total, total, 0, "playable", installing, ""); if (!status_file) say("ok\n"); return 0; }
        return failed((unsigned)result, "The install status could not be read.", installing);
      }
      continue;
    }
    unreadable = 0;
    status.status[sizeof status.status - 1] = 0;
    done = status.downloaded; total = status.total;
    snprintf(line, sizeof line, "p %llu %llu %s\n", (unsigned long long)done, (unsigned long long)total, status.status);
    if (!status_file) say(line);
    put("run", done, total, 0, status.status, installing, "");
    if (status.error.code) {
      status.error.description[sizeof status.error.description - 1] = 0;
      return failed((unsigned)status.error.code, status.error.description[0] ? status.error.description : "The install failed.", installing);
    }
    if (!strcmp(status.status, "playable") || !strcmp(status.status, "completed")) {
      put("ok", total, total, 0, status.status, installing, "");
      if (!status_file) say("ok\n");
      return 0;
    }
    // Atualização ou DLC sem o jogo instalado: o console aceita e fica em "none" com 0 bytes para sempre.
    // Depois de 60 s assim, desiste para a fila seguir.
    if ((!status.status[0] || !strcmp(status.status, "none")) && !total) {
      if (++idle >= 60) return failed(0, "The console did not start installing (an update or DLC needs the game installed first).", installing);
    } else idle = 0;
    if (!strcmp(status.status, "error")) return failed(0, "The install failed.", installing);
  }
}

#define MAX_ITEMS 32

int main(void) {
  // Sem o Nimbo do outro lado, escrever no socket daria SIGPIPE e mataria o instalador no meio.
  signal(SIGPIPE, SIG_IGN);
  char magic[8], path[1024], name[256];
  if (!read_line(magic, sizeof magic)) return 1;
  if (!strcmp(magic, "PKI1")) {
    if (!read_line(path, sizeof path) || !read_line(name, sizeof name)) return 1;
    return install_one(path, name);
  }
  if (strcmp(magic, "PKI2")) return 1;
  // Lista: "<n>", depois para cada pacote: caminho, nome, arquivo de status.
  char count_line[16];
  if (!read_line(count_line, sizeof count_line)) return 1;
  int n = atoi(count_line);
  if (n < 1 || n > MAX_ITEMS) return 1;
  static char paths[MAX_ITEMS][1024], names[MAX_ITEMS][256], files[MAX_ITEMS][512];
  for (int i = 0; i < n; ++i)
    if (!read_line(paths[i], sizeof paths[i]) || !read_line(names[i], sizeof names[i]) || !read_line(files[i], sizeof files[i])) return 1;
  for (int i = 0; i < n; ++i) { status_file = files[i]; put("wait", 0, 0, 0, "-", "", ""); }
  say("ready\n");
  for (int i = 0; i < n; ++i) { status_file = files[i]; install_one(paths[i], names[i]); }
  return 0;
}
