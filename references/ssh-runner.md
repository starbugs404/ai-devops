# SSH 실행 방식

상태 점검과 환경 조사의 명령은 모두 이 형식으로 보낸다. SKILL.md와 reference 파일의 명령 예시는 이 형식의 `chk` 블록 안에 넣어 실행하는 것을 전제로 한다.

## 1. 접속

Claude Code의 **Bash 도구**(Windows에서는 Git Bash)로 실행한다. PowerShell에는 heredoc이 없으므로 쓰지 않는다.

```bash
ssh -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=5 -o ServerAliveCountMax=3 \
    <host> 'bash -s' <<'EOF'
<2절 프리앰블>
<chk 블록들>
EOF
```

- `BatchMode=yes`: 비밀번호나 호스트 키 확인 프롬프트에서 멈추지 않고 바로 실패한다. 실패하면 그 서버 전체가 확인 불가다(사유: SSH 인증 또는 호스트 키). 비밀번호를 대신 넣거나 `StrictHostKeyChecking=no`로 우회하지 않는다. 처음 접속하는 서버면 사용자에게 `! ssh <host>`로 호스트 키를 직접 확인해 달라고 한다.
- `'bash -s'`와 따옴표 친 heredoc(`<<'EOF'`)을 쓰면 로컬 셸이 `$`, 따옴표, 백슬래시를 건드리지 않고 그대로 보낸다. 서버에 스크립트 파일을 만들지 않는다. 원격 셸이 bash로 정해지므로 `pipefail`, `PIPESTATUS`가 동작한다.
- `ssh host '...'` 한 줄에 awk, `sh -c '...'`, 정규식을 겹쳐 넣지 않는다. 따옴표가 깨진다.
- SSH 한 번에 영역 하나씩 보낸다. 상태 점검은 기본 정보·시스템, Docker, 웹·PHP, MySQL, 로그·보안 단위, 환경 조사는 `audit.md` 4절의 한 절(4.1 OS·자원, 4.2 패키지 …) 단위다. Bash 도구의 `timeout`은 그 호출 안 chk 제한초 합계보다 넉넉히 준다.

## 2. 프리앰블

heredoc 맨 앞에 그대로 넣는다.

```bash
set -u
export LC_ALL=C
if timeout -k 1 5 true 2>/dev/null; then export TO_K='-k 2s'; else export TO_K=''; fi   # CentOS 6(coreutils 8.4)의 timeout은 -k가 없다
chk() {   # 사용: chk '<라벨>' <제한초> <<'CMD' ... CMD
  local label=$1 t=$2 cmd rc
  cmd=$(cat)
  printf '\n### %s\n' "$label"
  { timeout $TO_K "$t" bash -o pipefail -c "$cmd"'
__ps=("${PIPESTATUS[@]}"); echo "[pipestatus] ${__ps[*]}"' </dev/null 2>&1 1>&3 3>&- \
      | sed 's/^/[stderr] /'; rc=${PIPESTATUS[0]}; } 3>&1
  printf '### exit=%s  %s\n' "$rc" "$label"
}
```

- chk 안의 명령은 별도 bash에서 돈다. 프리앰블에서 정한 변수(예: `MYSQL`)는 `export`해야 chk 안에서 보인다.
- 로그 점검은 `safe-output.md`의 함수를 프리앰블 뒤에 넣고 `export -f safe_log_summary`한다. 로그 생산 명령과 필터를 같은 원격 chk 안에서 실행한다. 원문을 로컬 도구 출력으로 받은 뒤 필터링하지 않는다.
- `TO_K`는 `timeout`이 `-k`(제한 시간이 지나도 안 끝나면 2초 뒤 강제 종료)를 지원하면 `-k 2s`, 아니면 빈 값이다. CentOS 6(coreutils 8.4)의 `timeout`은 `-k`가 없어서, `timeout -k`를 그대로 쓰면 모든 chk가 `exit=125`와 `[stderr] timeout: invalid option -- 'k'`로 실패한다. chk 안에서 `timeout`을 직접 쓸 때도 `timeout $TO_K 30s …`처럼 따옴표 없이 써서, 빈 값이면 사라지게 한다. `-k`가 없으면 제한 시간에 TERM만 보내고 강제 종료(KILL)는 하지 않는다.
- `LC_ALL=C`는 `free`, `vmstat`, `date` 출력이 서버 로캘(한국어 등)에 따라 바뀌어 파싱이 틀어지는 것을 막는다. 그래서 chk 안에서 `locale`을 실행하면 항상 `C`가 나온다. 서버의 로캘은 `audit.md` 4.1처럼 `localectl status`나 `/etc/locale.conf`·`/etc/default/locale`에서 읽는다.

## 3. chk 사용법과 출력 해석

```bash
chk '라벨' 10 <<'CMD'
<명령>
CMD
```

| 출력 | 의미 | 처리 |
|---|---|---|
| `### exit=124` 또는 `137`, `[pipestatus]` 줄 없음 | 제한 시간 초과, 강제 종료 | 확인 불가(타임아웃). 다시 실행하지 않음 |
| `[pipestatus] 0 1` | 앞단 성공, grep 일치 없음 | 정상 무매칭 → 판정 가능 |
| `[pipestatus]` 첫 값이 0이 아님 (예: `2 1`, `1 0`) | 앞단 명령 실패 | 확인 불가. `[stderr]` 줄에서 사유를 적음 |
| `[pipestatus] 141 ...` | 앞단이 `head`에 끊김 (SIGPIPE) | 잘림 → "일부만 확인" |
| `[pipestatus] 126`/`127` | 실행 권한 없음 / 명령 없음 | 확인 불가 (도구 없음). 환경 조사에서는 설치되지 않음일 수 있으니 패키지 DB나 경로로 따로 확인 |
| `[stderr] ...` | 표준 오류 | 버리지 않고 판정 근거로 씀 |

- `[pipestatus]`는 명령의 **마지막 파이프라인**만 반영한다. 한 chk에 명령을 여러 개 넣으면 앞 명령이 실패해도 `[pipestatus] 0`이 나올 수 있다. 판정에 쓰는 명령마다 `|| echo "[fail] <이름> rc=$?"`를 붙이거나, 파이프라인이면 chk를 나눠 마지막 줄에 둔다.
- 첫 값뿐 아니라 **모든 단계**를 확인한다. 중간 파서나 TLS 검증이 실패하면 뒤의 명령이 성공해도 확인 불가 또는 해당 검증 실패다. 일반적인 grep 무매칭(1) 예외를 파서 오류나 TLS 오류에 적용하지 않는다.
- `ls ... | wc -l`, `cmd | grep -c`처럼 앞단이 실패해도 뒷단이 `0`을 출력하는 경우가 있다. 출력값보다 `[pipestatus]` 첫 값을 먼저 본다. 0이 아니면 그 `0`은 측정값이 아니다.
- 필터 파이프라인 앞단에 `2>&1`을 붙이지 않는다. 오류 메시지가 grep에 걸러져 사라진다. 예외는 정보를 stderr로 내는 명령(`docker logs`, `nginx -v`, `nginx -V`)이다. 이때는 `2>&1`이 필요하고, 명령 자체의 실패는 `[pipestatus]` 첫 값으로 가린다.
- chk의 표준입력은 `/dev/null`이다. `bash -s`가 스크립트를 표준입력에서 읽기 때문에, 표준입력을 읽는 명령이 나머지 스크립트를 먹어 버리는 것을 막는다. `docker exec -i`, `ssh`처럼 표준입력을 쓰는 명령은 넣지 않는다.
- 제한초(두 번째 인자)는 SKILL.md 2절(상태 점검) 또는 `audit.md` 2절(환경 조사)의 시간 제한이다. 일반 명령은 따로 `timeout`을 붙이지 않아도 된다. `find`의 `nice`/`ionice`처럼 안쪽에 timeout을 둘 때는 chk 제한초를 그보다 길게 준다.

## 4. 두 표본 (10초 간격)

누적 카운터는 **SSH 한 번, chk 하나 안에서** 두 번 측정한다. 명령을 두 번 따로 보내면 그 사이에 추론 시간이 들어가 간격이 10초가 아니게 된다. 표본마다 시각을 찍고, 증가량은 실제 경과 시간을 기준으로 해석한다.

```bash
chk '카운터 두 표본' 50 <<'CMD'
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  awk '/^TcpExt:/ { if (!h) { split($0,k); h=1 } else { for (i=2;i<=NF;i++) if (k[i]=="ListenOverflows"||k[i]=="ListenDrops"||k[i]=="TCPTimeWaitOverflow") print k[i], $i } }' /proc/net/netstat || echo "[fail] $1 netstat rc=$?"
  ss -Hlnt || echo "[fail] $1 ss rc=$?"
}
sample A
sleep 10
sample B
CMD
```

- 표본 하나가 실패해도 블록 전체가 멈추지 않도록 명령마다 `|| echo "[fail] ..."`를 붙인다. `[fail]`이 있는 값은 증가량 계산에서 뺀다.
- 같은 서버의 카운터(netstat, ss, MySQL, APCu/OPcache, mod_status)는 한 블록에 같이 넣어도 된다. 그러면 표본 시각이 서로 맞는다.
- 제한초는 (표본 명령 시간 × 2) + 10초 + 여유로 잡는다. `sleep` 시간도 서버당 점검 상한에 포함된다.
- 두 표본 사이 `Uptime`·`start_time`이 바뀌거나 카운터가 줄었으면 증가량을 계산하지 않는다(SKILL.md 4절).

## 5. docker exec

```bash
docker exec <C> sh -c 'command -v timeout'        # 컨테이너마다 처음 한 번 확인
docker exec <C> timeout 10 sh -c '<명령>'
```

- 호스트 쪽 제한(chk)만 있으면 docker 클라이언트만 끊기고 컨테이너 안의 프로세스는 계속 돌 수 있다. 그래서 컨테이너 안에도 `timeout`을 건다.
- 컨테이너에 `timeout`이 없으면 바로 끝나는 명령(`ls`, `readlink`, 작은 설정 파일 `cat`, `php -v`)만 실행한다. 오래 걸릴 수 있는 것(큰 로그 `tail`, `grep -R`)은 확인 불가로 둔다.
- BusyBox 1.30 미만은 `timeout -t 10 <명령>` 문법이다. `timeout 10`이 사용법 오류를 내면 이 형태로 한 번만 바꿔 실행한다.

## 6. 예시 (quick, 기본 정보·시스템)

```bash
ssh -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=5 -o ServerAliveCountMax=3 \
    web01 'bash -s' <<'EOF'
set -u
export LC_ALL=C
if timeout -k 1 5 true 2>/dev/null; then export TO_K='-k 2s'; else export TO_K=''; fi   # CentOS 6(coreutils 8.4)의 timeout은 -k가 없다
chk() {
  local label=$1 t=$2 cmd rc
  cmd=$(cat)
  printf '\n### %s\n' "$label"
  { timeout $TO_K "$t" bash -o pipefail -c "$cmd"'
__ps=("${PIPESTATUS[@]}"); echo "[pipestatus] ${__ps[*]}"' </dev/null 2>&1 1>&3 3>&- \
      | sed 's/^/[stderr] /'; rc=${PIPESTATUS[0]}; } 3>&1
  printf '### exit=%s  %s\n' "$rc" "$label"
}

chk '기본 정보' 10 <<'CMD'
hostname; date '+%F %T %Z'; nproc
uptime -s || echo "[fail] uptime rc=$?"
grep -E '^(NAME|VERSION)=' /etc/os-release || echo "[fail] os-release rc=$?"
CMD

chk '메모리·디스크' 10 <<'CMD'
free -m || echo "[fail] free rc=$?"
df -hP -x tmpfs -x devtmpfs -x overlay -x squashfs || echo "[fail] df rc=$?"
df -iP -x tmpfs -x devtmpfs -x overlay -x squashfs || echo "[fail] df-i rc=$?"
CMD

chk 'vmstat 5초' 15 <<'CMD'
vmstat 1 5
CMD
EOF
```

## 7. 긴 출력 받기 (환경 조사의 패키지 목록 등)

`rpm -qa`, `dpkg-query -W`, `systemctl list-unit-files`처럼 수백~수천 줄인 출력은 화면(Bash 도구 결과)으로 받지 않는다. 길면 잘리거나 따로 저장되어 전체를 받았는지 확인하기 어렵다. SSH 결과를 로컬 산출물 폴더(`audit.md` 2.1)로 바로 받고, 화면에서는 chk 표시 줄과 줄 수만 본다.

```bash
OUT="server-audit/<host>/<YYYYMMDD-HHMMSS>"; mkdir -p "$OUT"
ssh -o BatchMode=yes -o ConnectTimeout=5 <host> 'bash -s' > "$OUT/packages.raw" <<'EOF'
<2절 프리앰블>
chk '패키지 목록' 30 <<'CMD'
rpm -qa --qf '%{NAME}\t%{EPOCH}\t%{VERSION}\t%{RELEASE}\t%{ARCH}\n' | LC_ALL=C sort
CMD
EOF
echo "ssh rc=$?"
grep -E '^(###|\[pipestatus\]|\[stderr\])' "$OUT/packages.raw"
echo "data lines: $(grep -cvE '^(###|\[pipestatus\]|\[stderr\]|$)' "$OUT/packages.raw")"
```

- `[pipestatus]` 첫 값이 0이고 `### exit=0`일 때만 전체 목록으로 본다. 아니면 "일부만 수집"으로 적는다.
- 내용은 파일에서 파싱해 `packages.tsv`(`audit.md` 7절)를 만든다. 만든 뒤 `.raw` 파일은 지운다. 7절 산출물 목록에 없는 파일이다.
- 이렇게 받는 것은 비밀이 없는 목록(패키지 이름·버전, 서비스·unit 이름)뿐이다. 설정 값은 `audit.md` 2절대로 원격에서 안전한 필드만 골라 화면으로 받는다.
- SSH 자체의 오류(접속 실패 등)는 파일이 아니라 화면에 나온다. `ssh rc`가 0이 아니면 파일 내용을 쓰지 않는다.
