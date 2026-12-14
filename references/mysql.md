# MySQL

## 0. 접속과 세션 설정

heredoc 프리앰블(`ssh-runner.md` 2절, chk 정의 다음)에 둔다. chk 안에서 보이도록 `export`한다. `$TO_K`는 프리앰블에서 먼저 정해지므로 여기서 값이 들어간다(`-k`를 지원하지 않는 서버에서는 빈 값).

```bash
export MYSQL="timeout $TO_K 15s mysql --defaults-extra-file=<auth_file> --connect-timeout=5 -N -B"
export MYSQL_V="timeout $TO_K 15s mysql --defaults-extra-file=<auth_file> --connect-timeout=5"   # 세로 출력(\G)용
export MYSQL_PRE="SET SESSION TRANSACTION READ ONLY; SET SESSION MAX_EXECUTION_TIME=10000;"
```

chk 블록 안에서는 이렇게 쓴다:

```bash
$MYSQL -e "$MYSQL_PRE <쿼리>"
```

- `MAX_EXECUTION_TIME`은 5.7.8 이상에서 SELECT에만 적용된다. `SHOW` 문에는 적용되지 않으므로 `SHOW`는 가벼운 것만 쓴다.
- `Unknown system variable 'MAX_EXECUTION_TIME'`이 나오면(5.7.8 미만, MariaDB) `-e`의 나머지 문장도 실행되지 않는다. `MYSQL_PRE`에서 그 부분만 빼고 한 번만 다시 실행한다(SKILL.md 2절의 구버전 옵션 재시도와 같은 예외). MariaDB(10.1.1+)에서는 대신 `SET SESSION max_statement_time=10;` (단위: 초)을 쓸 수 있다. 설정할 수 없으면 SELECT 시간 제한은 클라이언트 `timeout`뿐이라고 적는다.
- 비밀번호를 `-p`로 넘기지 않는다. 접속 정보는 환경 파일의 `auth_file`에 적힌 파일로만 읽는다. `auth_file`이 없으면 이 영역 전체가 확인 불가다.
- SSH 계정의 `~/.my.cnf`는 환경 파일에 `auth_file: ~/.my.cnf`처럼 적었을 때만 쓴다. 명령에는 `--defaults-extra-file=$HOME/.my.cnf`로 적는다(`=` 뒤의 `~`는 셸이 풀지 않는다). 적혀 있지 않으면 그 파일이 있어도 쓰지 않는다. 그 파일의 계정이 쓰기 권한을 가진 계정일 수 있다.
- 먼저 역할과 버전, DB 서버 코어 수를 확인한다. 웹 서버의 코어 수를 쓰지 않는다.

```sql
SELECT VERSION(), @@hostname, @@read_only, @@super_read_only;
```

- 역할이 `primary`인데 `read_only=1` 또는 `super_read_only=1`이면 쓰기 불가 장애이므로 🔴 위험 후보다. 역할이 `replica`인데 `read_only=0`이면 실수 쓰기로 복제가 깨질 수 있으므로 🟡 주의로 적는다(승인된 multi-primary 등 예외 제외). MariaDB와 MySQL 5.7.8 미만에는 `super_read_only`가 없어서 이 SELECT가 `Unknown system variable` 오류로 끝난다. 그때는 그 변수를 빼고 한 번만 다시 실행한다.

DB 서버 코어 수는 DB 호스트에 SSH가 허용돼 있으면 `nproc`, 아니면 환경 파일 값, 둘 다 없으면 확인 불가로 두고 Threads_running 판정을 보류한다.

**버전별 차이**

| 항목 | 5.7 | 8.0 ~ 8.0.21 | 8.0.22+ / 8.4 |
|---|---|---|---|
| 복제 상태 | `SHOW SLAVE STATUS` | `SHOW SLAVE STATUS` | `SHOW REPLICA STATUS` (8.4는 SLAVE 문 제거) |
| 지연 필드 | `Seconds_Behind_Master` | 같음 | `Seconds_Behind_Source` |
| 스레드 필드 | `Slave_IO_Running`, `Slave_SQL_Running` | 같음 | `Replica_IO_Running`, `Replica_SQL_Running` |
| 잠금 대기 | `information_schema.INNODB_LOCK_WAITS` | `performance_schema.data_lock_waits` | 같음 |

## 1. 연결 (quick 이상)

설정값은 한 번만 본다:

```sql
SHOW GLOBAL VARIABLES WHERE Variable_name IN
 ('max_connections','slow_query_log','long_query_time','innodb_buffer_pool_size',
  'log_bin','binlog_expire_logs_seconds','expire_logs_days');
```

상태값과 누적 카운터는 **한 chk 블록에서 10초 간격 두 표본**으로 받는다(`ssh-runner.md` 4절). standard 이상이면 3절(잠금)과 5절(버퍼 풀) 카운터도 같은 표본에 넣어 측정 시각을 맞춘다. 제한초는 50초 정도로 준다.

```bash
q="SHOW GLOBAL STATUS WHERE Variable_name IN (
 'Uptime','Threads_connected','Threads_running','Max_used_connections',
 'Aborted_connects','Slow_queries','Questions',
 'Table_locks_immediate','Table_locks_waited',
 'Innodb_row_lock_current_waits','Innodb_row_lock_waits','Innodb_row_lock_time',
 'Innodb_buffer_pool_read_requests','Innodb_buffer_pool_reads',
 'Innodb_buffer_pool_pages_total','Innodb_buffer_pool_pages_free','Innodb_buffer_pool_wait_free')"
sample() {
  echo "[sample] $1 t=$(date +%s.%N)"
  $MYSQL -e "$MYSQL_PRE $q" || echo "[fail] $1 mysql rc=$?"
}
sample A
sleep 10
sample B
```

- `Aborted_connects`, `Slow_queries`, `Questions` 등은 두 표본의 증가량을 구한다. 두 표본 사이 `Uptime`이 줄었으면 재시작이므로 증가량을 계산하지 않는다.
- `Threads_running`에는 점검 세션 자신이 1 포함된다.
- `Max_used_connections`는 "서버 기동 이후 최고치"라고 표시한다. `max_connections` 대비 85%를 넘었으면 과거 포화 이력으로 비고에 적는다.
- 바이너리 로그가 켜져(`log_bin=ON`) 있는데 보관 기간 변수가 모두 0이면 오래된 binlog가 지워지지 않아 디스크가 찰 수 있으므로 비고에 적는다. 결과에 있는 변수만 보고, 없는 변수를 0으로 치지 않는다. `binlog_expire_logs_seconds`는 MySQL 8.0과 MariaDB 10.6 이상에만 있고, `expire_logs_days`는 MySQL 8.4에서 없어졌다. 하나라도 0보다 크면 보관 기간이 있다. 둘 다 결과에 없으면 보관 설정은 확인 불가다.
- 누적값과 증가량을 따로 적는다.
- 웹 서버에서 앱이 DB 연결을 자주 새로 맺는지는 웹 서버의 TIME_WAIT 분포(상대방 포트 3306)로 본다(`system-network.md` 5.1).

## 2. 연결 분포와 장시간 쿼리 (standard 이상)

쿼리 원문(`INFO`)은 가져오지 않는다.

```sql
SELECT COUNT(*) AS visible_connections,
       COALESCE(SUM(COMMAND='Sleep'),0) AS sleep_total,
       COALESCE(SUM(COMMAND='Sleep' AND TIME>=60),0) AS sleep_60s,
       COALESCE(SUM(COMMAND='Sleep' AND TIME>=300),0) AS sleep_300s
  FROM information_schema.PROCESSLIST
 WHERE ID <> CONNECTION_ID();

SELECT ID, USER, DB, COMMAND, TIME, STATE
  FROM information_schema.PROCESSLIST
 WHERE ID <> CONNECTION_ID()
   AND COMMAND NOT IN ('Sleep','Daemon','Binlog Dump','Binlog Dump GTID')
   AND USER NOT IN ('system user','event_scheduler')
   AND TIME > 5
 ORDER BY TIME DESC LIMIT 15;
```

- 8.0.22 이상에서 `performance_schema.processlist`를 쓸 수 있으면 그쪽을 쓴다(`information_schema.PROCESSLIST`는 조회 중 전역 뮤텍스를 잡고, 8.0에서 폐기 예정이다). 컬럼 이름은 같다.
- `visible_connections`가 `Threads_connected`보다 확실히 적으면 PROCESS 권한이 부족한 것이다. "일부 연결만 보임"으로 적고 장시간 쿼리 판정 범위를 밝힌다.
- 60초 이상 쿼리는 위험 후보다. 승인된 배치·백업 계정(environment에 있으면)인지, 잠금 대기를 만들고 있는지 3번 결과와 대조한다.
- 쿼리 내용이 꼭 필요하면 `LEFT(INFO, 60)`을 쓰되 문자열·숫자 리터럴을 `?`로 바꿔서 보여 준다. 기본은 출력하지 않는다.

## 3. 잠금 (standard 이상)

MyISAM 테이블 잠금, 메타데이터 잠금, InnoDB 행 잠금은 **따로** 보고한다.

잠금 카운터(`Table_locks_*`, `Innodb_row_lock_*`)는 1절 두 표본 블록에서 이미 받는다. 현재 대기 세션은 따로 본다:

```sql
SELECT ID, USER, DB, TIME, STATE
  FROM information_schema.PROCESSLIST
 WHERE ID <> CONNECTION_ID()
   AND STATE IN ('Waiting for table level lock','Waiting for table metadata lock','Locked')
 ORDER BY TIME DESC LIMIT 15;
```

- `Table_locks_waited`는 누적값이다. 1절 두 표본의 증가량을 구하고, 현재 `Waiting for table level lock` 세션이 있는지 함께 본다. 이 카운터는 MyISAM 전용이 아니므로 그렇게 단정하지 않는다.
- 메타데이터 잠금 대기(`Waiting for table metadata lock`)는 별도 항목으로 적는다.

장기 트랜잭션 (Sleep 연결도 트랜잭션을 쥐고 있을 수 있다):

```sql
SELECT trx_mysql_thread_id, trx_state,
       TIMESTAMPDIFF(SECOND, trx_started, NOW()) AS age_sec,
       trx_rows_locked, trx_tables_locked
  FROM information_schema.INNODB_TRX
 ORDER BY trx_started LIMIT 10;
```

행 잠금 대기 관계 (버전에 맞는 하나만):

```sql
-- 5.7
SELECT requesting_trx_id, blocking_trx_id FROM information_schema.INNODB_LOCK_WAITS LIMIT 10;
-- 8.x
SELECT REQUESTING_ENGINE_TRANSACTION_ID, REQUESTING_THREAD_ID,
       BLOCKING_ENGINE_TRANSACTION_ID, BLOCKING_THREAD_ID
  FROM performance_schema.data_lock_waits LIMIT 10;
-- 대상 테이블이 필요하면 sys.innodb_lock_waits의 locked_table, wait_age_secs만 조회
-- (waiting_query, blocking_query, sql_kill_* 컬럼은 가져오지 않는다)
```

권한이 없으면 확인 불가로 적는다. KILL이나 DDL은 제안만 하고 실행하지 않는다.

## 4. 복제 (quick 이상)

- 환경 파일에서 역할이 primary이고 복제 채널이 없으면 **해당 없음**이다.
- replica인데 상태 행이 없으면 위험 후보다(복제 설정 사라짐). 정상으로 적지 않는다.
- 전체 출력을 보고서에 복사하지 않고 필요한 필드만 뽑는다:

```bash
$MYSQL_V -e 'SHOW REPLICA STATUS\G' | grep -E '^\s*(Channel_Name|Replica_IO_Running|Replica_SQL_Running|Seconds_Behind_Source|Last_IO_Errno|Last_IO_Error_Timestamp|Last_SQL_Errno|Last_SQL_Error_Timestamp|SQL_Delay):'
# 5.7 / 8.0.21 이하는 SHOW SLAVE STATUS와 Slave_*/Seconds_Behind_Master
```

  필드 이름이 필요하므로 `-N -B` 없이 `\G`로 받는다. `2>&1`을 붙이지 않는다. 접속·권한 오류가 grep에 걸러지면 "상태 행 없음"과 구분되지 않는다. `[pipestatus]`로 판단한다:

  | `[pipestatus]` | 의미 |
  |---|---|
  | `0 0` | 상태 행 있음 → 필드로 판정 |
  | `0 1` | 조회는 성공했고 상태 행이 없음 → primary면 해당 없음, replica면 위험 후보 |
  | 첫 값이 0이 아님 (예: `1 1`, `124 1`) | 접속·권한 오류 또는 타임아웃 → 확인 불가. `[stderr]`로 사유 기록 |

  오류 메시지 본문(`Last_*_Error`)에는 쿼리 일부가 들어갈 수 있어 번호와 시각만 적는다.
- 채널이 여럿이면 채널마다 판정한다.
- 지연 NULL, IO/SQL 스레드 `No`/`Connecting` 지속은 정상으로 적지 않는다. 계획된 중단이면 사용자가 알려 준 경우에만 "계획된 중단"으로 표시한다.
- `SQL_Delay`가 설정돼 있거나 `target_delay_sec`가 있으면 그 목표와 비교한다.
- 지연 0초만으로 복제가 건전하다거나 데이터가 일치한다고 쓰지 않는다. 스레드 상태와 최근 오류를 함께 본다.

## 5. 버퍼 풀 (standard 이상)

버퍼 풀 카운터(`Innodb_buffer_pool_*`)는 1절 두 표본 블록에서 받는다.

- 두 표본으로 적중률 = `1 − ΔInnodb_buffer_pool_reads / ΔInnodb_buffer_pool_read_requests`.
- 분모가 0이거나 `Uptime`이 줄었으면 계산하지 않는다.
- 적중률은 시스템 I/O wait, `wait_free` 증가와 함께 해석한다. free 페이지가 적다는 것만으로 판정하지 않는다(정상적으로 꽉 차 있는 것이 보통이다).

## 6. slow log (standard 이상)

slow log에는 쿼리 원문이 그대로 들어 있다(WHERE 조건의 개인정보 포함). 파일의 SQL 줄, `mysql.slow_log` 표의 `sql_text`, digest 표의 `QUERY_SAMPLE_TEXT`는 출력하지 않는다.

### 6.1 설정 (standard 이상)

```sql
SELECT @@slow_query_log, @@long_query_time, @@slow_query_log_file, @@log_output;
```

- `slow_query_log`가 OFF(0)면 "가시성 부족"으로 주의다. 점검 중에 켜지 않는다.
- `log_output`에 `FILE`이 없으면(예: `TABLE`만) 6.2 파일 요약은 해당 없음이다. `mysql.slow_log` 표는 조회하지 않는다.
- DB가 컨테이너 안이면 `slow_query_log_file`(컨테이너 안 경로)을 호스트에서 읽을 경로로 바꾼다. 마운트는 `docker inspect --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}' <C>`로 본다.
- DB에 접속할 수 없으면 환경 파일 DB 절의 `slow_log` 경로로 6.2만 한다. 둘 다 없으면 6.2도 확인 불가다.

### 6.2 파일 요약 (standard 이상, DB 접속 없이 가능)

아래 awk는 `# User@Host`, `# Query_time`, `SET timestamp=` 줄만 해석하고 집계값만 내보낸다. SQL 줄은 읽기만 하고 출력하지 않는다. 계정 이름은 영문·숫자·`_.-`만 남기고, 출발지 호스트는 쓰지 않는다.

회전 직후에는 지금 파일이 24시간을 덮지 못한다. 그래서 48시간 안에 바뀐 가장 최근 회전 파일(`slow.log-날짜`, `slow.log.1`, `.gz`) 하나를 앞에 붙여 읽는다. 파일마다 끝에서 200,000줄까지만 읽는다. 제한초는 20초 정도로 준다.

```bash
f=<slow_log 파일>
[ -e "$f" ] || echo NOFILE; [ -r "$f" ] || echo NOREAD; [ -s "$f" ] || echo EMPTY
prev=$(find "${f%/*}" -maxdepth 1 -type f -name "${f##*/}[-.]*" -mmin -2880 | xargs -r ls -t | awk 'NR == 1')
echo "prev=${prev:-none}"
mk="@@slowlog-current-$$@@"
{
  case "$prev" in
    *.gz) gzip -cd "$prev" | tail -n 200000 ;;
    ?*)   tail -n 200000 "$prev" ;;
  esac
  echo "$mk"
  tail -n 200000 "$f"
} | awk -v mk="$mk" -v now="$(date +%s)" -v tz="$(date +%z)" '
function tzoff(z,  s) { s = substr(z, 2, 2) * 3600 + substr(z, 4, 2) * 60; return (substr(z, 1, 1) == "-") ? -s : s }
BEGIN { o = tzoff(tz); u = "?" }
$0 == mk { seg = 1; next }
{ lines[seg + 0]++ }
/^# User@Host: / { u = $3; sub(/\[.*/, "", u); gsub(/[^A-Za-z0-9_.-]/, "", u); u = substr(u, 1, 32); if (u == "") u = "?"; next }
/^# Query_time: / { qt = $3 + 0; ex = 0; for (i = 2; i < NF; i++) if ($i == "Rows_examined:") ex = $(i + 1) + 0; pend = 1; next }
pend && /^SET timestamp=[0-9]+;$/ {
  pend = 0; ts = substr($0, 15) + 0; all++
  if (ts <= now - 86400) older++
  else {
    n++; byu[u]++; byh[int(((ts + o) % 86400) / 3600)]++; sum += qt
    if (qt > mx) mx = qt
    if (ex > mxe) mxe = ex
    if (qt < 1) b1++; else if (qt < 10) b10++; else if (qt < 60) b60++; else b60p++
    if (first == "" || ts < first) first = ts
    if (ts > last) last = ts
  }
  u = "?"; next
}
END {
  print "lines_read prev", lines[0] + 0, "current", lines[1] + 0, "limit 200000"
  print "entries_read", all + 0, "in_24h", n + 0, "covers_24h", (older ? "yes" : "unknown")
  if (n) {
    printf "age first_h %.1f last_min %.0f\n", (now - first) / 3600, (now - last) / 60
    printf "query_time max %.2f avg %.2f\n", mx, sum / n
    print "query_time_buckets lt1s", b1 + 0, "1to10s", b10 + 0, "10to60s", b60 + 0, "ge60s", b60p + 0
    print "rows_examined_max", mxe + 0
    for (h = 0; h < 24; h++) if (h in byh) print "hour", h, byh[h]
    for (j = 1; j <= 5; j++) {
      bk = ""; bv = 0
      for (k in byu) if (byu[k] > bv) { bv = byu[k]; bk = k }
      if (bk == "") break
      print "user", bv, bk; delete byu[bk]
    }
  }
}'
```

- 시각은 항목마다 있는 `SET timestamp`(epoch)로 판단하므로 `log_timestamps`(UTC/SYSTEM)와 관계없다. `hour`는 서버 시간대 기준이다.
- `covers_24h yes`면 24시간보다 오래된 항목까지 읽었으므로 24시간을 다 덮었다. `unknown`이면 더 오래된 항목이 없어서 덮었는지 알 수 없다(그 사이 느린 쿼리가 원래 없었을 수도 있다). 보고서에 그대로 적는다.
- `lines_read`의 `current`가 200000이면 지금 파일의 앞부분은 읽지 못했다. "일부만 확인"으로 적는다.
- `NOFILE`·`NOREAD`는 확인 불가 사유로 적는다. 회전 직후의 빈 파일(`EMPTY`)은 정상일 수 있고, 회전 파일 쪽 결과로 판정한다. `[pipestatus]`의 첫 값은 지금 파일을 읽은 `tail`의 결과다. 회전 파일을 읽다 난 오류는 `[stderr]`로 확인한다.
- 건수는 `long_query_time`에 따라 크게 달라지므로 그 값(6.1, 없으면 설정 파일)과 함께 적는다.
- 어떤 쿼리가 느린지는 6.3(deep)의 digest 요약으로 본다. 파일의 SQL 줄로 찾지 않는다.

### 6.3 느린 쿼리 패턴 (deep 전용, DB 접속 필요)

`performance_schema`의 digest 요약을 본다. digest 문장은 서버가 값을 `?`로 바꾼 문장이라 값(개인정보)이 없고, 테이블·열 이름만 남는다.

```bash
$MYSQL -e "$MYSQL_PRE SELECT @@performance_schema;"
$MYSQL -e "$MYSQL_PRE
SELECT IFNULL(SCHEMA_NAME,'-'), COUNT_STAR,
       ROUND(SUM_TIMER_WAIT/1e12,1), ROUND(AVG_TIMER_WAIT/1e12,3), ROUND(MAX_TIMER_WAIT/1e12,3),
       SUM_ROWS_EXAMINED, SUM_ROWS_SENT, SUM_NO_INDEX_USED, FIRST_SEEN, LAST_SEEN,
       LEFT(DIGEST_TEXT,160)
  FROM performance_schema.events_statements_summary_by_digest
 WHERE SCHEMA_NAME IN ('<schema1>','<schema2>')
 ORDER BY SUM_TIMER_WAIT DESC LIMIT 10" | sed -E "s/'[^']*'/'?'/g"
$MYSQL -e "$MYSQL_PRE SELECT COUNT_STAR FROM performance_schema.events_statements_summary_by_digest WHERE DIGEST IS NULL"
```

열 순서: 스키마, 실행 횟수, 전체 시간(초), 평균(초), 최대(초), 읽은 행, 보낸 행, 인덱스 없이 실행한 횟수, 처음 본 시각, 마지막 본 시각, digest 문장(160자).

- `SELECT *`를 쓰지 않는다. 8.0부터 있는 `QUERY_SAMPLE_TEXT` 열에는 값이 그대로 들어 있다. 마지막 `sed`는 혹시 남은 따옴표 안 문자열을 가리는 보조 장치다.
- `@@performance_schema`가 0이면 확인 불가다(MariaDB는 기본으로 꺼져 있다). 켜려면 재시작이 필요하므로 조치 제안에만 적는다.
- 스키마는 환경 파일 `schemas_for_size`의 앱 스키마를 쓴다. 비어 있으면 조건을 `SCHEMA_NAME NOT IN ('mysql','sys','performance_schema','information_schema')`로 바꾼다.
- 표는 서버 기동(또는 마지막 초기화) 이후 누적이다. `FIRST_SEEN`·`LAST_SEEN`과 `Uptime`을 함께 적고 "최근"이라고 단정하지 않는다. 표를 초기화(`TRUNCATE`)하지 않는다.
- `DIGEST IS NULL` 행의 `COUNT_STAR`가 크면 digest 표가 가득 차서(`performance_schema_digests_size`) 일부 패턴이 한 행으로 묶였다. 비고에 적는다.
- 8.0 이상은 `ROUND(QUANTILE_95/1e12,3)`(95% 지점 실행 시간)을 더 볼 수 있다.
- 보고서에는 상위 5개까지만 옮긴다. 판정은 하지 않고 참고 정보로 적는다. `SUM_NO_INDEX_USED`가 크거나 읽은 행이 보낸 행보다 훨씬 많은 패턴은 인덱스 확인을 조치 제안에 적는다.

## 7. 테이블 크기 (deep 전용)

`schemas_for_size`에 지정된 스키마만 조회한다. 전체 스키마 정렬은 하지 않는다.

```sql
SELECT table_schema, table_name, engine,
       ROUND((data_length+index_length)/1024/1024/1024,2) AS gb,
       table_rows AS approx_rows
  FROM information_schema.TABLES
 WHERE table_schema IN ('<schema1>','<schema2>')
 ORDER BY data_length+index_length DESC LIMIT 10;
```

- InnoDB `table_rows`와 크기는 통계 기반 **추정값**이라고 적는다.
- 크기만으로 장애나 위험으로 판정하지 않는다. 엔진(MyISAM/InnoDB)과 함께 참고 정보로 보고한다.
