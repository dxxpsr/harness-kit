# harness-kit

[English](README.md) | **한국어**

평소 말로 목표를 적으면 그에 맞는 **하네스**를 만들어 주는 Claude Code 플러그인입니다. 하네스는 프로젝트의 `.claude/` 폴더에 설치되는 작은 AI 작업 팀입니다.

```text
하네스 팀 구성해줘
# or
에이전트 팀 구성해줘
```

목표를 따로 적지 않아도 됩니다. harness-kit이 프로젝트를 훑어보고 맞는 팀 후보(예: 기능 개발, 버그 수정, 코드 리뷰)를 선택지로 보여 줍니다. 만들 팀이 정해져 있으면 `/harness-kit:new 기능 개발 팀 만들어줘`처럼 바로 적어도 됩니다.

harness-kit은 목표를 분석해 일에 필요한 만큼 역할을 나누고, 설계를 바꿀 만한 점은 질문으로 확인합니다. 그다음 만들 파일, 바꿀 설정, hook 명령을 모두 미리보기로 보여 줍니다. 그 미리보기를 그대로 승인하기 전에는 하네스 파일을 하나도 설치하지 않습니다. 설치가 끝나면 팀 전용 명령으로 실행합니다. 예를 들면 `/feature 비밀번호 재설정 API`처럼 씁니다.

만들어지는 것:

- **역할마다 에이전트**(누구인지)와 **플레이북 스킬**(어떻게 일하는지: 절차, 체크리스트, 결과물 형식)이 한 쌍씩 생깁니다.
- **실행 명령** `/<이름>`이 생깁니다. 역할을 순서대로 실행하고 역할 사이에 파일을 넘겨 줍니다.
- **hook은 검증된 레시피로만 만듭니다.** 예를 들어 체크리스트를 다 채우지 못한 역할에게 다시 일을 시키는 점검 hook이 있습니다.
- **`.env`를 기본으로 보호합니다.** Claude가 프로젝트의 비밀 환경 변수 파일을 읽지 못하게 막습니다.
- **말없이 덮어쓰지 않습니다.** Claude에게 맡기는 지시가 아니라 스크립트가 직접 확인합니다. 이미 있는 하네스 파일은 덮어쓰지 않고, 공용 보호 파일과 `settings.json`에는 추가만 하며, 모든 변경을 미리보기로 먼저 보여 줍니다. 설치 도중 실패하면 전부 되돌립니다.

만들어진 하네스는 harness-kit 없이도 동작합니다. 저장소를 받은 팀원은 플러그인을 설치하지 않아도 `/<이름>`을 쓸 수 있습니다.

## 필요 환경

- Claude Code
- Node.js 18.3 이상 (플러그인 스크립트와 `env-guard` hook이 Node로 실행됩니다. npm 패키지는 필요 없습니다)

## 설치

이 저장소를 로컬에 받은 뒤 Claude Code에서 실행합니다.

```text
/plugin marketplace add /path/to/harness-kit
/plugin install harness-kit@harness-kit
```

개발 중에 설치하지 않고 시험해 보려면 Claude Code를 이렇게 시작합니다.

```bash
claude --plugin-dir /path/to/harness-kit
```

## 사용법

```text
/harness-kit:new <원하는 팀의 목표>
```

"하네스 팀 구성해줘", "에이전트 팀 구성해줘"처럼 그냥 말로 요청해도 됩니다. 이때는 Claude가 알아서 스킬을 시작합니다. 다른 스킬이 실행되면 `/harness-kit:new`를 직접 입력하세요.

목표가 없어도 됩니다. 위처럼 목표 없이 요청하거나 `/harness-kit:new`만 입력하면, 프로젝트를 훑어보고 맞는 팀 후보를 선택지로 보여 줍니다. 이때 보는 것은 `package.json`, `go.mod` 같은 프로젝트 설정 파일, 최상위 폴더, `package.json`의 스크립트 이름뿐입니다. 스크립트 명령과 `.env` 파일 내용은 읽지 않습니다. 예를 들어 코드 프로젝트라면 기능 개발, 버그 수정, 코드 리뷰 팀을 제안합니다. 후보 대신 원하는 목표를 직접 적어도 됩니다.

진행 순서:

1. **상태 확인**: 기존 에이전트, 스킬, 하네스, `.env` 파일 목록을 확인합니다. `.env` 파일은 이름만 보고 내용은 읽지 않습니다. `package.json`, `src/` 폴더, `test` 스크립트 같은 프로젝트 신호도 함께 모읍니다.
2. **설계**: Claude가 최종 결과물을 기준으로 역할을 정하고, 설계를 바꿀 만한 점은 선택지가 있는 질문으로 확인합니다. 질문마다 기본값이 있습니다.
3. **미리보기**: 역할, 도구, 작업 흐름, hook 명령, `settings.json`에 추가될 내용, 파일 목록을 그대로 보여 주고 마지막에 승인 코드를 붙입니다.
4. **승인**: 승인, 변경 요청, 취소 중에서 고릅니다.
5. **설치**: 승인한 미리보기가 지금 만들 내용과 여전히 같을 때만 스크립트가 파일을 씁니다. 그다음 Claude가 팀 사용법을 안내합니다.

이번 버전은 실행 하네스(실제로 일을 하는 팀)를 만듭니다. 설계·기획 하네스, 코드베이스 분석, hook 레시피 추가, 설치된 하네스 수정, 템플릿은 다음 버전에서 지원할 예정입니다.

## 생성되는 파일

기능 개발 하네스를 예로 들면 다음과 같습니다.

```text
.claude/
├── settings.json                          # .env 보호 규칙 추가 (기존 내용은 유지)
├── agents/
│   ├── feature-planner.md
│   ├── feature-implementer.md
│   ├── feature-tester.md
│   └── feature-reviewer.md                # 결과물 점검 hook 포함
├── skills/
│   ├── feature/SKILL.md                   # 실행 명령 /feature
│   ├── feature-planner-playbook/SKILL.md  # / 메뉴에서 숨김
│   ├── feature-implementer-playbook/SKILL.md
│   ├── feature-tester-playbook/SKILL.md
│   └── feature-reviewer-playbook/SKILL.md
├── hooks/harness-kit/env-guard.mjs        # 프로젝트 보호 hook 스크립트
└── harness-kit/
    ├── feature.json                       # 하네스 기록: 설계도, 소유 파일, 해시
    └── _project.json                      # 프로젝트 전체 보호 기록
work/feature/<topic>/                      # 역할끼리 주고받는 결과물
```

- 실행 명령은 직접 입력했을 때만 실행됩니다(`disable-model-invocation: true`). 팀이 실수로 시작되는 일은 없습니다.
- 에이전트는 메인 대화의 모델을 그대로 씁니다. 생성된 에이전트에는 `permissionMode`나 `mcpServers`를 넣지 않습니다.
- 플레이북은 `/` 메뉴에 나타나지 않고, 해당 에이전트가 실행될 때 자동으로 로드됩니다.

## 보호 설정

프로젝트마다 한 번만 설치하고 모든 하네스가 함께 씁니다. 하네스를 지워도 남습니다.

| 층 | 내용 | 효과 |
|---|---|---|
| 1 | `.claude/settings.json`의 `permissions.deny`: `Read(**/.env)`, `Read(**/.env.*)`, `Read(**/.envrc)`, 그 뒤에 예외 `Read(!**/.env.example)` | Claude의 Read/Edit/Write 도구, 파일 검색(가능한 범위까지), `cat .env` 같은 단순한 Bash 읽기를 거부합니다. 바로 적용됩니다 |
| 2 | `env-guard` hook (모든 Bash 명령 실행 전) | 비밀 환경 변수 파일 이름이 들어 있지만 1층에서 막히지 않은 Bash 명령은 실행 전에 확인을 묻습니다. `node -e` 한 줄 코드나 스크립트가 여기에 해당합니다. `cat .env` 같은 단순 읽기는 묻지 않고 바로 거부됩니다 |
| 3 | 샌드박스 `sandbox.filesystem.denyRead` | 선택 사항이고 harness-kit이 설정하지 않습니다. 모든 명령의 파일 읽기를 막을 수 있지만, 모든 명령의 실행 방식이 바뀌고 Windows 네이티브 환경에서는 쓸 수 없습니다 |

한계: 목적은 비밀 값이 Claude와의 대화에 나오지 않게 하는 것입니다. 프로그램이나 스크립트가 파일을 직접 여는 경우(예: 앱이 dotenv로 `.env`를 읽는 경우)는 막지 않습니다.

`settings.json`에는 추가만 합니다. 빠진 항목만 뒤에 덧붙이고 기존 키, 값, 순서는 그대로 둡니다. 안전하게 합칠 수 없으면 파일을 건드리지 않고 설치를 멈춥니다.

- 파일을 해석할 수 없을 때(주석, BOM, 문법 오류): 고친 뒤 다시 실행하라고 안내합니다.
- JSON으로는 올바르지만 구조가 예상과 다를 때(예: `permissions`가 객체가 아님): 파일을 고친 뒤 다시 실행하라고 안내합니다.
- JSON으로는 올바르지만 일부 값을 바꾸지 않고는 다시 쓸 수 없을 때(아주 큰 정수, `1.0`이나 `1e2` 같은 숫자, 중복 키, 이스케이프된 문자): 메시지 끝에 빠진 항목을 `settings.json` 형식의 JSON으로 보여 줍니다. 예: `{"permissions":{"deny":[...]},"hooks":{"PreToolUse":[...]}}`. 직접 파일에 합친 뒤 다시 실행하면 됩니다.

## Hook: 폴더 신뢰와 끄는 방법

- 프로젝트 에이전트 파일 안의 hook(`output-check`)은 대화형 세션에서 Claude Code의 폴더 신뢰 확인 창을 승인한 뒤에만 실행됩니다. 그 전에는 아무 표시 없이 건너뜁니다. 확인 창이 뜨지 않는 비대화형 실행(`claude -p`, Agent SDK)도 마찬가지입니다.
- `.claude/settings.json`의 hook(`env-guard`)은 다릅니다. Claude Code 문서에 따르면 비대화형 실행에서는 신뢰 확인 없이 프로젝트 설정의 hook을 실행합니다. `.env` 차단 규칙은 신뢰 여부와 상관없이 적용됩니다.
- 나만 hook을 모두 끄려면 `.claude/settings.local.json`(개인용 파일이라 커밋하지 않습니다)에 `"disableAllHooks": true`를 넣습니다. 공유 파일인 `.claude/settings.json`에 넣으면 모두에게 꺼집니다. 어느 쪽이든 `env-guard` 보호 hook까지 모든 hook이 꺼지고, `.env` 차단 규칙만 남습니다. hook 하나만 없애려면 해당 항목을 지웁니다. 에이전트 파일에서는 `hooks:` 블록을 지우고, `env-guard`는 `settings.json`의 항목을 지운 뒤 스크립트 파일도 지웁니다.

## 커밋할 파일

harness-kit은 커밋하지 않고 `.gitignore`도 고치지 않습니다.

| 경로 | 커밋 여부 |
|---|---|
| `.claude/agents/`, `.claude/skills/`, `.claude/hooks/harness-kit/`, `.claude/settings.json` | 커밋합니다. 팀원이 플러그인 없이 하네스를 쓸 수 있습니다 |
| `.claude/harness-kit/<name>.json`, `.claude/harness-kit/_project.json` | 커밋합니다. 어떤 파일이 어느 하네스 것인지 기록하며, 처음 요청한 문장도 들어 있습니다 |
| `.claude/harness-kit/drafts/` | 커밋하지 않습니다. 임시 초안입니다 |
| `work/<name>/` | 필요에 따라 정합니다 |

초안 관련 참고: Claude Code의 기본(default) 권한 모드와 accept-edits 모드에서는 `.claude/` 아래에 초안을 쓸 때 권한 확인 창이 뜹니다. `.claude/`가 보호 폴더이기 때문입니다. 확인 창에서 "Yes, and allow Claude to edit files in this project's .claude folder for this session"을 고르면 초안을 고칠 때마다 다시 묻지 않습니다.

새 실행 명령이 `/` 메뉴에 보이지 않으면 `/reload-skills`를 실행하세요.

## 플러그인 폴더 구성

| 폴더 | 무엇인가 | 언제 쓰이나 | 사용자 프로젝트에 복사되나 |
|---|---|---|---|
| `references/` | Claude가 읽는 안내 문서입니다. 역할 설계(`role-design`), hook 고르기(`hook-selection`), 설계도 작성(`blueprint-schema`), 에이전트·스킬 작성(`writing-agents`, `writing-skills`), 설치 후 안내(`usage-guide`)를 다룹니다 | `/harness-kit:new`가 단계마다 필요한 문서를 읽습니다. 설계 단계에서 읽고, 사용 안내(`usage-guide`)는 설치 뒤에 읽습니다 | 아니요 |
| `recipes/` | 검증된 hook 틀입니다. 레시피마다 실행 시점, hook 종류, 받을 수 있는 값이 정해져 있습니다. `env-guard`(비밀 환경 변수 파일 이름이 들어간 Bash 명령을 실행 전에 확인)와 `output-check`(체크리스트를 다 채우지 못한 역할에게 재작업 지시) 두 가지가 있습니다 | 설계도에는 레시피 이름과 값만 적고, 실제 hook은 스크립트가 레시피로 만듭니다. 그래서 Claude가 hook 명령을 마음대로 쓰지 못합니다 | 일부만 복사됩니다. `env-guard` 스크립트는 `.claude/hooks/harness-kit/`에 복사되고, `output-check`는 에이전트 파일 안의 hook 항목이 됩니다 |
| `scripts/` | 매번 똑같이 동작해야 하는 Node.js 부분입니다. `kit.mjs`에 명령 4개(`status`, `plan`, `apply`, `validate`)가 있고, `lib/`에 검증, 파일 생성, 미리보기와 승인 코드, `settings.json` 병합, 롤백 포함 설치가 들어 있습니다 | `/harness-kit:new`가 Bash로 `kit.mjs`를 실행합니다. 상태 확인에서 `status`, 미리보기에서 `plan`, 설치에서 `apply`를 쓰고, 그다음 `validate`를 한 번 실행합니다. `apply`는 쓴 파일을 검증하고 오류가 있으면 되돌립니다 | 아니요 |

정리하면 `references/`는 Claude의 판단을 안내하고, `recipes/`는 hook이 될 수 있는 범위를 제한하며, `scripts/`는 모든 파일 쓰기와 검사를 맡습니다. 그래서 안전 규칙이 Claude가 지시를 잘 따르는지에 달려 있지 않습니다.

## 개발

```bash
npm test
```

테스트는 의존성 없이 `node:test`로 돌아갑니다. 단, 테스트 스크립트의 `--test-concurrency` 옵션은 Node.js 20.10 이상이 필요합니다. 플러그인 매니페스트는 다음 명령으로 검증합니다.

```bash
claude plugin validate . --strict
```

폴더 구조:

```text
.claude-plugin/      plugin.json, marketplace.json
skills/new/          /harness-kit:new 스킬
references/          스킬이 읽는 안내 문서 (역할 설계, 설계도 스키마, 에이전트·스킬 작성법, hook, 사용 안내)
recipes/             검증된 hook 레시피 (env-guard, output-check)
scripts/kit.mjs      유일한 스크립트: status | plan | apply | validate
scripts/lib/         검증, 파일 생성, 계획, `settings.json` 병합, 롤백 포함 설치
tests/               node:test 테스트와 픽스처
```

## 라이선스

아직 정하지 않았습니다.
