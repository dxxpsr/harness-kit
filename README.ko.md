# harness-kit

[![version](https://img.shields.io/github/package-json/v/dxxpsr/harness-kit)](https://github.com/dxxpsr/harness-kit)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](https://code.claude.com/docs/en/plugins)
[![node >= 18.3](https://img.shields.io/badge/node-%3E%3D18.3-339933)](https://nodejs.org)

[English](README.md) | **한국어**

평소 말로 목표를 적으면 **하네스**를 만들어 주는 Claude Code 플러그인입니다. 하네스는 프로젝트의 `.claude/` 폴더에 설치되는 AI 작업 팀(역할 에이전트, 역할별 플레이북, 실행 명령)이며, 정확한 미리보기를 승인한 뒤에만 설치됩니다.

```text
하네스 팀 구성해줘
# or
에이전트 팀 구성해줘
```

## 주요 기능

- **목표에서 팀까지**: 역할마다 에이전트 하나와 플레이북 스킬(절차, 체크리스트, 결과물 형식)을 만들고, `/feature` 같은 실행 명령이 역할을 순서대로 돌립니다. 목표가 없으면 프로젝트를 보고 맞는 팀을 제안합니다.
- **기획 팀**: 기획 하네스는 먼저 인터뷰한 뒤 도메인 정리, 기획서, 설계, 작업 계획을 작성하고 `handoff.md`로 마무리합니다. 실행 하네스와 짝으로 설치하면(예: `/blog-plan`과 `/blog`) 실행 팀이 그 핸드오프를 받아 일합니다.
- **내 코드에 맞춤**: 코드 프로젝트에서는 읽기 전용 에이전트가 프로젝트의 코드 규칙을 찾고, 규칙마다 근거 파일을 붙입니다.
- **안전하게 설계**: 미리보기를 승인하기 전에는 아무 파일도 만들거나 바꾸지 않고, hook은 검증된 레시피로만 만들며, `.env` 파일을 보호하고, 설치가 중간에 실패하면 모두 되돌립니다.
- **나중에 바꾸기**: `/harness-kit:edit`으로 하네스를 바꾸거나 연결하거나 지웁니다. 직접 고친 내용은 지키고, 바꾸는 파일은 모두 백업하며, 변경을 되돌릴 수 있습니다.
- **한국어 또는 영어**: 한국어로 요청하면 미리보기, 결과, 오류가 한국어로 나옵니다.

설치된 하네스는 harness-kit 없이도 동작합니다. 저장소를 받은 팀원은 플러그인 없이 `/<name>`을 실행할 수 있습니다.

## 설치

```text
/plugin marketplace add dxxpsr/harness-kit
/plugin install harness-kit@harness-kit
```

## 업데이트

```bash
claude plugin update harness-kit@harness-kit
```

Claude Code 안에서는 `/plugin`의 Installed 탭에서 Update now를 누릅니다.

## 사용법

| 명령 | 하는 일 |
|---|---|
| `/harness-kit:new [목표]` | 하네스를 설계하고 미리보기를 보여 준 뒤, 승인하면 설치합니다 |
| `/harness-kit:edit [바꿀 내용]` | 설치된 하네스를 바꾸거나 연결하거나 지우거나 되돌리고, `.env` 보호 수준을 바꿉니다 |
| `/harness-kit:check` | 설치된 하네스를 점검하고 문제를 쉽게 설명합니다. 아무것도 바꾸지 않습니다 |

```text
/harness-kit:new 기능 개발 팀 만들어줘
/feature 비밀번호 재설정 API
```

```text
/harness-kit:edit
# or
하네스 수정해줘
```

수정할 때마다 바꾸거나 지우는 파일을 먼저 `.claude/harness-kit/backups/`에 복사합니다. "마지막 변경 되돌려줘"라고 하면 되돌립니다.

```text
/harness-kit:check
# or
하네스 점검해줘
```

## 파일 구성

```text
.claude/
├── agents/<name>-<role>.md                  # 역할마다 에이전트 하나
├── skills/<name>/SKILL.md                   # 실행 명령 /<name>
├── skills/<name>-<role>-playbook/SKILL.md   # 역할마다 플레이북 하나, / 메뉴에는 숨김
├── hooks/harness-kit/*.mjs                  # hook 스크립트, 모든 하네스가 함께 사용
├── settings.json                            # .env 보호 추가, 기존 내용 유지
└── harness-kit/                             # 설치 기록
work/<name>/<topic>/                         # 역할끼리 주고받는 파일(기획 팀은 docs/<name>/)
```

## Hook 레시피

| 레시피 | 하는 일 |
|---|---|
| `env-guard` | 비밀 env 파일을 언급하는 Bash 명령 전에 묻습니다(프로젝트 전체, `.env` 보호의 일부) |
| `output-check` | 역할이 체크리스트를 끝내지 않았으면 다시 일하게 합니다 |
| `bash-confirm` | 재귀 삭제, git 이력 재작성, push, 패키지 배포, 서비스 배포 같은 위험한 명령 전에 묻습니다 |
| `auto-format` | 역할이 작성하거나 수정한 파일을 프로젝트의 포매터로 정리합니다(Prettier, Biome, Black, Ruff, gofmt, rustfmt) |
| `lint-feedback` | 역할이 작성하거나 수정한 파일을 프로젝트의 린터로 검사하고(ESLint, Biome, Ruff) 문제를 역할이 고치게 합니다 |
| `protect-paths` | lock 파일, 마이그레이션, 지정한 경로를 고치기 전에 묻습니다 |

"묻는다"는 Claude Code가 먼저 확인 창을 띄운다는 뜻입니다. 내 환경에서만 모든 hook을 끄려면 `.claude/settings.local.json`에 `"disableAllHooks": true`를 넣으십시오. `.env` 읽기 차단 규칙은 그대로 남습니다.

## .env 보호

프로젝트마다 한 번 설치됩니다. Claude가 `.env`, `.env.*`, `.envrc`를 읽지 못하게 막는 `permissions.deny` 규칙(`.env.example`은 읽을 수 있음)과 `env-guard` hook입니다. `/harness-kit:edit`으로 수준을 바꿀 수 있습니다: `full`, `deny-only`(hook 없이 규칙만), `off`. 프로그램이 이 파일을 직접 여는 것까지 막으려면 Claude Code의 선택 기능인 샌드박스를 사용하십시오. https://code.claude.com/docs/en/sandboxing 을 참고하십시오.

## 템플릿

| 템플릿 | 명령 | 종류 | 팀이 하는 일 |
|---|---|---|---|
| `code-review` | `/change-review` | 실행 | 변경을 심각도별로 리뷰하고, 고른 지적 사항만 고칩니다 |
| `domain-planning` | `/domain-plan` | 기획 | 인터뷰한 뒤 도메인 정리, 기획서, 설계, 작업 계획, 핸드오프를 작성합니다 |
| `content-production` | `/content` | 실행 | 확인받은 개요로 초안을 작성하고 최종 원고로 다듬습니다 |
| `research` | `/research` | 실행 | 웹 출처를 모아 교차 확인하고, 출처를 붙인 보고서를 작성합니다 |

## 라이선스

MIT 라이선스입니다. [LICENSE](LICENSE)를 보십시오.
