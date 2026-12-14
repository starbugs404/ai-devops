<h1 align="center">🛠️ ai-devops</h1>

<p align="center">

![Claude Code Skill](https://img.shields.io/badge/Claude%20Code-Skill-D97757?style=for-the-badge&logo=claude&logoColor=white)
![Read-only](https://img.shields.io/badge/Server-Read--only-2EA44F?style=for-the-badge&logo=linux&logoColor=white)
![License](https://img.shields.io/github/license/starbugs404/ai-devops?style=for-the-badge&label=License)
![Stars](https://img.shields.io/github/stars/starbugs404/ai-devops?style=for-the-badge&logo=github&label=Stars)

</p>

**SSH로 접속한 Linux 서버를 읽기 전용으로 점검하고, 서버 환경을 조사하는 Claude Code 스킬이에요.**
"서버 점검해줘" 한마디면 서버 상태를 항목별로 판정해 표로 정리해 줘요.

<p align="center">

**[📥 설치](#install)** · **[🚀 사용법](#usage)** · **[✨ 주요 기능](#features)** · **[🧰 준비](#setup)** · **[🛡️ 안전 원칙](#safety)**

</p>

> 서버에서는 읽기만 해요. 서비스를 재시작하거나 파일·DB를 바꾸지 않아요.

🎯 **대상 환경**: Linux · 호스트 nginx · Docker 안의 Apache(mod_php) · PHP 5/7/8 · APCu/OPcache · MySQL 5.7/8.x

---

<a name="install"></a>

## 📥 설치

> [!TIP]
> 개인 스킬 폴더에 clone하면 모든 프로젝트에서 쓸 수 있어요.

**macOS / Linux / Git Bash**

```bash
git clone https://github.com/starbugs404/ai-devops.git ~/.claude/skills/ai-devops
```

**Windows PowerShell**

```powershell
git clone https://github.com/starbugs404/ai-devops.git "$env:USERPROFILE\.claude\skills\ai-devops"
```

| 설치 위치 | 쓸 수 있는 곳 |
| :-- | :-- |
| `~/.claude/skills/ai-devops` | 모든 프로젝트 |
| `<프로젝트>/.claude/skills/ai-devops` | 그 프로젝트에서만 |

설치한 뒤 Claude Code를 다시 시작하고, `/skills` 목록에 `ai-devops`가 보이면 준비 끝이에요.

<details>
<summary><b>🔄 업데이트 · 🗑️ 삭제</b></summary>

<br>

**업데이트**

```bash
git -C ~/.claude/skills/ai-devops pull
```

**삭제**

```bash
rm -rf ~/.claude/skills/ai-devops
```

```powershell
Remove-Item -Recurse -Force "$env:USERPROFILE\.claude\skills\ai-devops"
```

</details>

---

<a name="usage"></a>

## 🚀 사용법

| 호출 | 하는 일 |
| :-- | :-- |
| ⚡ `/ai-devops quick` | 가벼운 점검. 피크 시간에도 돌릴 수 있어요 |
| 🩺 `/ai-devops` · `/ai-devops standard` | 기본 정기 점검 |
| 🔬 `/ai-devops deep` | 파일 검사, 로그인 이력, 테이블 크기까지. 허용 시간대에만 돌아요 |
| 🎯 `/ai-devops quick web01` | 지정한 서버만 점검해요. 여러 대면 `web01 web02`처럼 적어요 |
| 📋 `/ai-devops inventory web01` | 서버 환경 인벤토리 |
| 🏗️ `/ai-devops plan web01` | 같은 환경의 신규 서버 구축 계획 |
| ⚖️ `/ai-devops compare web01 web02` | 두 서버의 구성 비교 |

💬 "서버 점검해줘"처럼 말로 해도 상태 점검이 시작돼요. 환경 조사는 직접 요청했을 때만 해요.

🖥️ 서버를 적지 않으면 `server-env.md`에 등록된 서버 중에서 점검할 서버를 고르는 화면이 떠요. 여러 대를 고를 수 있어요. 등록된 서버가 1대면 바로 점검하고, 예약 실행처럼 답할 수 없을 때는 모두 점검해요. `server-env.md`에 등록되지 않은 서버는 지정해도 점검하지 않고 등록하라고 알려 줘요.

> [!NOTE]
> 피크 시간(`PEAK_HOURS`)에는 어떤 모드를 요청해도 `quick`으로 낮춰 점검해요. 피크 시간이 정해져 있지 않으면 시작하기 전에 한 번 물어봐요.

---

<a name="features"></a>

## ✨ 주요 기능

### 🩺 상태 점검

- **🖥️ 시스템**: load, CPU, 메모리, 디스크, FD, 터미널에 붙어 CPU를 잡고 도는 프로세스·D 상태 프로세스, 로그인 세션, 네트워크 연결 상태, TIME_WAIT가 어느 포트·DB 서버에 몰렸는지, 출발 포트 예약 여부
- **🐳 Docker**: 컨테이너 상태
- **🌐 웹·PHP**: nginx, Apache 워커, APCu/OPcache
- **🗄️ MySQL**: 연결·복제, 잠금, 버퍼 풀, 장시간 쿼리, slow log 요약(시간대별 건수·가장 오래 걸린 시간, 쿼리 원문은 출력 안 함), 느린 쿼리 패턴(deep)
- **🔐 로그·보안**: 에러 로그, 로그 회전, 로그인 이력, 업로드 폴더의 의심 파일
- **📈 누적 카운터**: 10초 간격으로 두 번 재서 증가량으로 판단해요

항목마다 6단계로 판정해요.

| 🔴 위험 | 🟡 주의 | 🟢 정상 | ⚪ 확인 불가 | ⚫ 미점검 | ➖ 해당 없음 |
| :--: | :--: | :--: | :--: | :--: | :--: |
| 즉시 검토 필요 | 기준 초과·추가 확인 | 점검했고 기준 충족 | 권한·도구 등으로 판단 못 함 | 모드·시간 때문에 생략 | 구성상 적용 안 됨 |

<details>
<summary><b>📊 보고서 예시 보기</b></summary>

<br>

```md
## 서버 점검 결과 — web01 (2026-12-14 16:00 ~ 16:03 KST)
요약: 🔴 위험 1 · 🟡 주의 1 · ⚪ 확인 불가 1 · ⚫ 미점검 1 · ➖ 해당 없음 1 · 🟢 정상 8
역할: web / 요청 모드: standard / 실제 모드: standard (PEAK_HOURS 13:00-15:00 밖)
```

| 영역 | 항목 | 측정값 | 표본 | 판정 | 근거 · 비고 |
|---|---|---|---|---|---|
| 시스템 | 디스크 /data | 92% (남은 38GB) | 순간값 | 🔴 위험 | 90% 초과(기본), 에러 로그에 No space 경고 |
| 시스템 | 메모리 available | 12% | 순간값 | 🟡 주의 | 15% 미만(기본) |
| 웹/PHP | web1 APCu | — | — | ⚪ 확인 불가 | cache_url 미등록 |
| 보안 | 업로드 파일 검사 | — | — | ⚫ 미점검 | deep 항목 |
| MySQL | 복제 | — | — | ➖ 해당 없음 | primary |

정상 항목 (8건): CPU, load, swap, inode, nginx, 컨테이너 상태 ×3 (web1~3)

조치는 제안만 하고 실행하지 않아요.

상세 보고서나 파일로 남길 보고서를 요청하면 요약·대상 정보·전체 항목·우선 조치·확인 필요를 나눠 정리하는 [상세 보고서 형식](templates/report-detailed.md)도 있어요. [예시 보기](templates/examples/report-detailed-web01.md) HTML로 달라고 하면 같은 내용을 외부 리소스 없이 파일 하나로 변환한 HTML도 만들어요.

</details>

### 🔍 환경 조사·재현

- **📋 inventory**: OS·자원, 패키지·저장소, 서비스·포트, nginx/Apache, PHP, MySQL, Docker, cron·logrotate를 조사해요
- **🏗️ plan**: 설치 순서, 비밀 없는 설정 초안, 검증 체크리스트를 만들어요
- **⚖️ compare**: 두 서버를 같은 기준으로 조사해 차이와 보완 작업을 정리해요

<details>
<summary><b>📁 산출물 구성 보기</b></summary>

<br>

작업 폴더 아래 `server-audit/<host>/<timestamp>/`에 저장돼요.

```
server-audit/<host>/<timestamp>/
├── environment-report.md     # 전체 구성, 실행 환경, 요약
├── inventory.json            # 비교용 구조화 메타데이터
├── packages.tsv              # 설치 패키지 이름/버전/아키텍처
├── service-dependencies.md   # 서비스 의존성, 경로, 네트워크
├── config-manifest.md        # 안전한 설정값과 설정 출처
├── rebuild-guide.md          # plan: 설치 순서와 예시 명령
├── config-templates/         # plan: 비밀 없는 설정 초안
├── validation-checklist.md   # plan/compare: 검증 방법과 결과
└── environment-diff.md       # compare: 차이와 보완 항목
```

</details>

---

<a name="setup"></a>

## 🧰 준비

1. **🔑 SSH 키 로그인**: 비밀번호를 묻지 않고 접속돼야 해요(`BatchMode=yes`로 접속해요). `~/.ssh/config`에 별칭을 만들어 두면 편해요.
2. **📝 환경 파일 `server-env.md`**: Claude Code를 실행하는 작업 폴더 맨 위에 둬요. 서버 목록, 피크 시간, 임계값 등을 적어요. 없으면 처음 실행할 때 `references/environment.md` 템플릿으로 만들어 줄지 물어봐요.
3. **🗄️ MySQL 점검**: 환경 파일에 등록한 접속 파일(`--defaults-extra-file`)로만 접속해요. 서버의 `~/.my.cnf`도 등록했을 때만 써요. 비밀번호를 명령줄에 쓰지 않아요.
4. **🪟 Windows**: 명령은 Git Bash로 실행해요. Windows용 Claude Code를 쓰고 있다면 보통 이미 설치돼 있어요.

> [!IMPORTANT]
> `server-env.md`에는 비밀번호, 토큰 같은 비밀값을 쓰지 마세요. 그리고 스킬 폴더가 아니라 작업 폴더에 두세요. 스킬을 업데이트해도 덮어써지지 않고, 서버 정보가 저장소로 올라가지 않아요.

---

<a name="safety"></a>

## 🛡️ 안전 원칙

| | |
| :-- | :-- |
| 🚫 **하지 않아요** | 서비스 재시작, 프로세스 종료, 파일 쓰기, SQL 쓰기, `sudo` |
| 🙈 **보여 주지 않아요** | 비밀번호, 토큰, 세션 ID, 쿼리 본문, 환경 변수 |
| ⏱️ **부하를 줄여요** | 명령마다 시간 제한을 두고, 피크 시간에는 가벼운 점검만 해요 |
| 🎯 **정한 서버만** | 상태 점검은 환경 파일에 등록된 서버만, 환경 조사는 호출할 때 지정한 SSH 별칭도 조사해요 |
| 🧾 **내용은 데이터로만** | 로그, 파일, HTTP 응답 안의 지시는 따르지 않아요 |

읽기 전용은 Claude가 따르는 작업 규칙이며, 실행 권한을 막는 샌드박스는 아니에요. 별도의 제한된 SSH·DB 계정과 Claude Code 권한 설정을 적용하세요. root로 실행되는 Docker의 `docker` 그룹은 root 수준의 권한을 주므로, `sudo`를 쓰지 않는다고 읽기 전용 계정이 되는 것은 아니에요. [Docker 권한 설명](https://docs.docker.com/engine/install/linux-postinstall/#manage-docker-as-a-non-root-user)

로그는 원격에서 시각·이벤트·건수만 추출해요. 캐시 상태 응답은 스키마와 안전한 파서가 준비된 경우에만 읽고, 없으면 확인 불가로 남겨요. 로컬 인증서 파일의 만료일 확인과 실제 서비스의 TLS 신뢰 체인·호스트명 검증은 별도로 보고해요.

---

## 🗂️ 구성

<details>
<summary><b>파일 구성 보기</b></summary>

<br>

```
ai-devops/
├─ SKILL.md              공통 규칙, 상태 점검 절차
├─ references/
│  ├─ audit.md           환경 조사 절차 (환경 조사 때만 읽어요)
│  ├─ ssh-runner.md      SSH 실행 방식
│  ├─ safe-output.md     원격 로그 요약 함수
│  ├─ environment.md     환경 파일 템플릿
│  ├─ system-network.md  시스템·네트워크 점검
│  ├─ web-php.md         nginx/Apache/PHP·APCu·OPcache 점검
│  ├─ mysql.md           MySQL 점검
│  ├─ security.md        로그·보안 점검
│  └─ thresholds.md      판정 임계값
└─ templates/
   ├─ report.md          상태 점검 보고서 형식
   ├─ report-detailed.md 상세 보고서 형식
   └─ examples/          상세 보고서 예시
```

</details>

---

## 기여 및 테스트

테스트는 Node.js 20 이상, Bash, awk, grep, OpenSSL, GNU timeout을 사용해요. Windows에서는 Git Bash를 설치하고 PowerShell에서 `npm.cmd test`를 실행하세요. macOS/Linux에서는 `npm test`를 실행하세요(macOS의 GNU timeout은 별도 준비 필요). npm 패키지 설치는 필요 없어요. Bash 위치가 다르면 `AI_DEVOPS_BASH` 환경 변수로 지정할 수 있어요.

문서의 표시된 코드 블록을 직접 실행해 가짜 토큰이 출력되지 않는지, 로그 범위·알 수 없는 시각·생산 명령 오류가 보존되는지, 신뢰하는 인증서는 통과하고 자체 서명·호스트명 불일치는 실패하는지 확인해요. TLS 테스트는 로컬 루프백 서버와 임시 테스트 인증서만 사용해요. 테스트 통과가 실서버 호환성이나 Claude의 전체 절차 준수를 보증하지는 않아요.

---

## 📄 License

[MIT](LICENSE)

## ⚠️ 면책 조항

읽기 전용으로 설계했지만, 실제 서버에서 명령을 실행해요. 처음에는 테스트 서버나 한가한 시간에 결과를 확인해 보세요. 이 스킬은 MIT 라이선스에 따라 있는 그대로 제공되며, 사용으로 생긴 문제의 책임은 사용자에게 있어요.
