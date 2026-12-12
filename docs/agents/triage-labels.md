# Triage Labels

The skills speak in terms of canonical triage roles. This file maps those roles to the actual strings used in this repo's tracker: the `.scratch/` markdown issue files.

## State roles (`Status:` line)

| Role                | String in our tracker | Meaning                                  |
| ------------------- | --------------------- | ---------------------------------------- |
| `needs-triage`      | `needs-triage`        | Maintainer needs to evaluate this issue  |
| `needs-info`        | `needs-info`          | Waiting on reporter for more information |
| `ready-for-agent`   | `ready-for-agent`     | Fully specified, ready for an AFK agent  |
| `ready-for-human`   | `ready-for-human`     | Requires human implementation            |
| `wontfix`           | `wontfix`             | Will not be actioned                     |

### 终态（不属于 triage 角色）

| 状态 | 写法 | 含义 |
| ---- | ---- | ---- |
| 完成 | `Status: done` | 工单已完成：勾掉验收项 + 加一行 `**Done:** <日期> · <commit>`。它不在上面五个 triage 角色里，所以不会和 `ready-for-*` 冲突。 |

## Category roles (`Category:` line)

| Role          | String in our tracker | Meaning                    |
| ------------- | --------------------- | -------------------------- |
| `bug`         | `bug`                 | Something is broken        |
| `enhancement` | `enhancement`         | New feature or improvement |

## Encoding

- State: `Status: ready-for-agent`
- Category: `Category: bug`

Every triaged issue file carries exactly one state role and one category role. A `wontfix` issue keeps its file; dead requests move to `.out-of-scope/` per the `triage` skill.

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding string from these tables.