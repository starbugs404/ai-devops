# 시스템 · 네트워크 · Docker

아래 명령은 모두 `ssh-runner.md`의 `chk` 블록 안에서 실행한다. 시간 제한과 종료 코드(`[pipestatus]`) 표시는 chk가 맡는다. 기준은 `thresholds.md`를 따른다.

## 1. 기본 리소스 (quick 이상)

```bash
uptime
nproc
free -m
df -hP -x tmpfs -x devtmpfs -x overlay -x squashfs
df -iP -x tmpfs -x devtmpfs -x overlay -x squashfs
vmstat 1 5
```

- `vmstat`의 **첫 데이터 행은 부팅 이후 평균**이므로 버린다. 나머지 4개 행으로 CPU(100 − id), wa, si/so를 계산한다. 4초 표본이므로 "단기 관측"이라고 적는다.
- st(steal)가 5%를 넘으면 비고에 적는다(가상화 호스트 경합).
- 상위 프로세스는 명령 인자 없이 본다:

```bash
ps -eo pid,user,%cpu,%mem,rss,etime,comm --sort=-%cpu | head -15
```

- `ps`의 `%CPU`는 지금 순간의 값이 아니라 **프로세스가 떠 있던 기간 전체의 평균**이다. 최근에 CPU를 많이 쓰기 시작한 프로세스는 아래쪽에 있을 수 있다. 참고값으로만 적고, CPU 판정은 `vmstat`으로 한다.

## 2. OOM · I/O 오류 (quick 이상)

### 2.1 저널 권한 확인 (먼저 실행)

`journalctl`은 권한이 없어도 오류 없이 빈 결과를 낼 수 있다. 그러면 "기록 없음"으로 잘못 판정된다. 저널을 쓰는 항목 전에 한 번 확인한다.

```bash
uptime -s                                   # 부팅 시각
id -nG                                      # root, adm, systemd-journal 포함 여부
journalctl -k -b -n 3 --no-pager            # 이번 부팅의 커널 로그가 보여야 한다
```

- 다음 중 하나면 **저널 읽기 불가**다: 출력에 `Hint: You are currently not seeing messages`, `No journal files were opened`, `insufficient permissions`가 있음 / 커널 로그가 한 줄도 없고 그룹에 root·adm·systemd-journal이 없음 / `journalctl` 없음(127).
- 이 결과를 이번 실행 동안 기억해서 logrotate와 SSH 로그인 항목(`security.md` 3절, 6절)에도 쓴다.
- `-q`는 쓰지 않는다. 권한 안내 문구를 숨겨서 위 판단을 못 하게 만든다.

### 2.2 커널 로그 검색

저널을 읽을 수 있을 때:

```bash
journalctl -k --since '24 hours ago' --no-pager \
  | grep -iE 'out of memory|oom-kill|killed process|i/o error|blk_update_request' | tail -20
```

저널 읽기 불가면 `dmesg`로 대체한다:

```bash
dmesg -T | grep -iE 'out of memory|oom-kill|killed process|i/o error|blk_update_request' | tail -20
```

- `dmesg`는 이번 부팅 기록만 있고 시각이 부정확할 수 있다고 적는다. `kernel.dmesg_restrict=1`이면 권한 오류가 난다(`[pipestatus]` 첫 값이 0이 아님).
- 둘 다 안 되면 확인 불가다. "기록 없음"으로 쓰지 않는다.
- 저널(또는 dmesg)을 실제로 읽었고 `[pipestatus]`가 `0 1 0`(읽기 성공, 일치 없음)일 때만 "최근 24시간 기록 없음"으로 적는다.

## 3. 파일 디스크립터 (standard 이상)

```bash
cat /proc/sys/fs/file-nr     # 할당됨  미사용  최대
cat /proc/sys/fs/file-max
```

시스템 사용률 = 첫 번째 값 / 세 번째 값.

주요 프로세스(nginx master/worker, mysqld, 컨테이너의 Apache 부모)는 PID를 확인한 뒤 각각 본다:

```bash
pgrep -o nginx; pgrep -o mysqld
docker inspect --format '{{.State.Pid}}' <CONTAINER>      # 호스트에서 본 PID
grep 'Max open files' /proc/<PID>/limits
ls -U /proc/<PID>/fd | wc -l
```

- 사용률 = 열린 FD 수 / soft limit. `unlimited`면 따로 표시한다.
- 다른 사용자 프로세스라 `/proc/<PID>/fd`를 못 읽으면 확인 불가다. 이때도 `wc -l`은 `0`을 출력하므로, `ls ... | wc -l`은 PID마다 chk를 나눠 마지막 줄에 두고 `[pipestatus]` 첫 값이 0인지 먼저 본다. 0이 아니면 그 `0`은 측정값이 아니다.

## 4. 삭제된 열린 파일 (deep 전용)

`df` 사용량과 실제 파일 크기가 맞지 않거나 디스크가 급증했을 때만, 확인된 PID로 한정해 본다:

```bash
ls -l /proc/<PID>/fd | grep '(deleted)' | head -20        # chk 제한초 15
```

`[pipestatus]` 첫 값이 0이 아니면(권한 없음) 확인 불가다.

전체 `lsof +L1`은 비용이 크므로 쓰지 않는다.

## 5. 네트워크 (standard 이상)

연결 상태별 개수 (파이프라인 하나로 세서 `[pipestatus]`로 성공 여부를 확인할 수 있게 한다):

```bash
ss -s
```

```bash
ss -Htan | awk '{print $1}' | sort | uniq -c | sort -rn     # ESTAB, TIME-WAIT, CLOSE-WAIT, SYN-RECV, LISTEN ...
```

LISTEN 소켓 대기열(Recv-Q 현재 대기 / Send-Q backlog)과 리슨 큐 오버플로는 **한 chk 블록에서 10초 간격 두 표본**으로 받는다(`ssh-runner.md` 4절). 오버플로는 `/proc/net/netstat`을 직접 읽는다. `nstat`은 기본 설정에서 이력 파일을 만들기 때문에 쓰지 않는다.

```bash
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  awk '/^TcpExt:/ { if (!h) { split($0, k); h=1 } else { for (i=2;i<=NF;i++) if (k[i]=="ListenOverflows"||k[i]=="ListenDrops") print k[i], $i } }' /proc/net/netstat || echo "[fail] $1 netstat rc=$?"
  ss -Hlnt || echo "[fail] $1 ss rc=$?"
}
sample A
sleep 10
sample B
```

- ListenOverflows/ListenDrops는 부팅 이후 누적값이므로 두 표본의 증가량으로만 판정한다.
- Recv-Q는 두 표본 모두에서 0보다 클 때만 "두 표본 연속"이라고 적는다.

전체 연결 목록(`ss -tanp` 전체)은 출력하지 않는다. 외부 연결 대조는 `security.md`에서 deep 모드로만 한다.

## 6. Docker (quick 이상)

```bash
docker ps -a --format '{{.Names}}\t{{.Status}}\t{{.Image}}'
```

환경 파일의 예상 컨테이너 목록과 대조한다. 목록에 있는데 보이지 않거나 `Exited`이면 위험 후보다.

컨테이너별로 필요한 필드만 본다. 전체 `docker inspect`는 환경변수(비밀번호 포함 가능)가 나오므로 금지다.

```bash
docker inspect --format \
  'status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} oom={{.State.OOMKilled}} restarts={{.RestartCount}} started={{.State.StartedAt}} created={{.Created}} memlimit={{.HostConfig.Memory}}' \
  <CONTAINER>
docker stats --no-stream --format '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}' <CONTAINER>
```

해석:
- `RestartCount`는 누적값이다. 컨테이너가 다시 만들어지면 0이 된다. `created`와 `started`가 크게 다르면 재생성이 아니라 재시작이다.
- `OOMKilled=false`는 "현재 컨테이너 수명 안에서 마지막 종료가 OOM이 아니었다"는 뜻이다. 과거 OOM이 없었다고 단정하지 않는다. 2번 항목의 커널 로그와 대조한다.
- `memlimit=0`이면 한도 없음이다. 이때는 호스트 메모리 기준으로만 판정한다. 한도가 있으면 호스트와 컨테이너를 **따로** 판정한다.
- healthcheck가 설정되지 않았으면 `health=none`이다. 이것은 해당 없음이고 정상이 아니다.
