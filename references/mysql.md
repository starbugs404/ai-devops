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
- 비밀번호를 `-p`로 넘기지 않는다. `~/.my.cnf`가 이미 구성된 서버라면 `--defaults-extra-file=<auth_file>` 옵션을 빼고 접속한다. `auth_file`도 없고 `~/.my.cnf` 접속도 안 되면 이 영역 전체가 확인 불가다.
- 먼저 역할과 버전, DB 서버 코어 수를 확인한다. 웹 서버의 코어 수를 쓰지 않는다.

```sql
SELECT VERSION(), @@hostname, @@read_only, @@super_read_only;
```

- 역할이 `primary`인데 `read_only=1` 또는 `super_read_only=1`이면 쓰기 불가 장애이므로 🔴 위험 후보다. 역할이 `replica`인데 `read_only=0`이면 실수 쓰기로 복제가 깨질 수 있으므로 🟡 주의로 적는다(승인된 multi-primary 등 예외 제외).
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
- 바이너리 로그가 켜져(`log_bin=ON`) 있는데 `binlog_expire_logs_seconds`와 `expire_logs_days`가 모두 0이면 디스크가 찰 수 있으므로 비고에 적는다.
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

## 6. slow_query_log (standard 이상)

OFF면 "가시성 부족"으로 주의다. 점검 중에 켜지 않는다.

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
