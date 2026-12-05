use super::model::{RenderedTray, TrayIconStatus, TrayMenuEntry, TrayState};

pub const MAX_ACTIVE_TASKS: usize = 5;
pub const MAX_AGENT_NAME_CHARS: usize = 14;
pub const MAX_TASK_TITLE_CHARS: usize = 24;
pub const MAX_STATUS_LABEL_CHARS: usize = 12;
pub const INFO_MENU_PREFIX: &str = "info:";

pub fn is_info_menu_id(id: &str) -> bool {
    id.starts_with(INFO_MENU_PREFIX)
}

pub fn truncate_text(raw: &str, max_chars: usize, fallback: &str) -> String {
    let cleaned = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let source = if cleaned.is_empty() {
        fallback
    } else {
        &cleaned
    };

    if max_chars == 0 {
        return String::new();
    }

    let char_count = source.chars().count();
    if char_count <= max_chars {
        return source.to_string();
    }
    if max_chars == 1 {
        return "…".to_string();
    }

    let prefix: String = source.chars().take(max_chars - 1).collect();
    format!("{prefix}…")
}

pub fn format_title(state: &TrayState) -> String {
    let TrayState::Ready { summary, .. } = state else {
        return String::new();
    };

    let mut title = String::new();
    for (symbol, count) in [
        ('!', summary.error_count),
        ('?', summary.pending_approvals),
        ('▶', summary.running_count),
    ] {
        if count == 0 {
            continue;
        }
        title.push(' ');
        title.push(symbol);
        if count > 99 {
            title.push_str("99+");
        } else {
            title.push_str(&count.to_string());
        }
    }
    title
}

pub fn format_tooltip(state: &TrayState) -> String {
    match state {
        TrayState::Loading => "Agents Office — 読み込み中…".to_string(),
        TrayState::Reconnecting => "Agents Office — サーバー未接続（再接続中…）".to_string(),
        TrayState::Offline => "Agents Office — サーバー未接続（オフライン）".to_string(),
        TrayState::Ready { summary, .. } => {
            if summary.error_count > 0 {
                format!(
                    "Agents Office — 稼働中: {} / 承認待ち: {} / エラー: {}",
                    summary.running_count, summary.pending_approvals, summary.error_count
                )
            } else {
                format!(
                    "Agents Office — 稼働中: {} / 承認待ち: {}",
                    summary.running_count, summary.pending_approvals
                )
            }
        }
    }
}

fn header_entry(id: &str, label: &str) -> TrayMenuEntry {
    TrayMenuEntry::Item {
        id: id.to_string(),
        label: label.to_string(),
        enabled: false,
    }
}

fn info_entry(id: impl Into<String>, label: impl Into<String>) -> TrayMenuEntry {
    TrayMenuEntry::Item {
        id: id.into(),
        label: label.into(),
        enabled: true,
    }
}

fn action_entry(id: &str, label: &str) -> TrayMenuEntry {
    TrayMenuEntry::Item {
        id: id.to_string(),
        label: label.to_string(),
        enabled: true,
    }
}

pub fn render_tray(state: &TrayState) -> RenderedTray {
    let mut entries = Vec::new();

    match state {
        TrayState::Loading => {
            entries.push(info_entry("info:status", "読み込み中…"));
        }
        TrayState::Reconnecting => {
            entries.push(info_entry("info:status", "サーバー未接続（再接続中…）"));
        }
        TrayState::Offline => {
            entries.push(info_entry("info:status", "サーバー未接続（オフライン）"));
        }
        TrayState::Ready {
            summary,
            active_tasks,
            hidden_active_task_count,
            agents,
        } => {
            entries.push(header_entry("header:summary", "稼働サマリー"));
            entries.push(info_entry(
                "info:summary",
                format!(
                    "実行枠 {}/{} · 実行中 {} · 待機中 {} · 承認待ち {}",
                    summary.slots_used,
                    summary.slots_total,
                    summary.running_tasks,
                    summary.queued_tasks,
                    summary.waiting_approval_tasks,
                ),
            ));

            entries.push(TrayMenuEntry::Separator);
            entries.push(header_entry("header:tasks", "進行中のタスク"));
            if active_tasks.is_empty() {
                entries.push(info_entry("info:tasks-empty", "進行中のタスクはありません"));
            } else {
                for (index, task) in active_tasks.iter().take(MAX_ACTIVE_TASKS).enumerate() {
                    let status =
                        truncate_text(&task.status_label, MAX_STATUS_LABEL_CHARS, "進行中");
                    let agent = truncate_text(&task.agent_name, MAX_AGENT_NAME_CHARS, "不明");
                    let title = truncate_text(&task.title, MAX_TASK_TITLE_CHARS, "無題");
                    entries.push(info_entry(
                        format!("info:task:{index}"),
                        format!("[{status}] {agent}: {title}"),
                    ));
                }

                let extra_from_slice = active_tasks.len().saturating_sub(MAX_ACTIVE_TASKS) as u32;
                let overflow = hidden_active_task_count.saturating_add(extra_from_slice);
                if overflow > 0 {
                    entries.push(info_entry("info:tasks-more", format!("他{overflow}件")));
                }
            }

            entries.push(TrayMenuEntry::Separator);
            entries.push(header_entry("header:agents", "エージェント"));
            if agents.is_empty() {
                entries.push(info_entry("info:agents-empty", "エージェントはいません"));
            } else {
                for (index, agent) in agents.iter().enumerate() {
                    let name = truncate_text(&agent.display_name, MAX_AGENT_NAME_CHARS, "不明");
                    let activity =
                        truncate_text(&agent.activity_label, MAX_STATUS_LABEL_CHARS, "待機中");
                    entries.push(info_entry(
                        format!("info:agent:{index}"),
                        format!("{name} — {activity}"),
                    ));
                }
            }
        }
    }

    entries.push(TrayMenuEntry::Separator);
    entries.push(action_entry("show", "バーチャルオフィスを表示"));
    entries.push(action_entry("toggle-mini", "小さなオフィスモード切替"));
    entries.push(action_entry("new-task", "新しい仕事を依頼…"));
    entries.push(action_entry("refresh", "最新の状態に更新"));
    entries.push(TrayMenuEntry::Separator);
    entries.push(action_entry("quit", "Agents Office を終了"));

    RenderedTray {
        title: format_title(state),
        tooltip: format_tooltip(state),
        icon: match state {
            TrayState::Ready { summary, .. } if summary.error_count > 0 => TrayIconStatus::Error,
            TrayState::Ready { summary, .. } if summary.pending_approvals > 0 => {
                TrayIconStatus::Approval
            }
            _ => TrayIconStatus::Normal,
        },
        entries,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tray::model::{TrayAgentItem, TrayRenderCache, TraySummary, TrayTaskItem};

    fn sample_summary() -> TraySummary {
        TraySummary {
            slots_used: 2,
            slots_total: 4,
            running_count: 2,
            pending_approvals: 1,
            error_count: 0,
            running_tasks: 1,
            queued_tasks: 3,
            waiting_approval_tasks: 1,
        }
    }

    #[test]
    fn formats_concise_title_including_errors_and_empty_when_idle_or_unavailable() {
        assert_eq!(format_title(&TrayState::Loading), "");
        assert_eq!(format_title(&TrayState::Reconnecting), "");
        assert_eq!(format_title(&TrayState::Offline), "");

        let idle = TrayState::Ready {
            summary: TraySummary {
                running_count: 0,
                pending_approvals: 0,
                error_count: 0,
                ..sample_summary()
            },
            active_tasks: vec![],
            hidden_active_task_count: 0,
            agents: vec![],
        };
        assert_eq!(format_title(&idle), "");

        let running_only = TrayState::Ready {
            summary: TraySummary {
                running_count: 2,
                pending_approvals: 0,
                error_count: 0,
                ..sample_summary()
            },
            active_tasks: vec![],
            hidden_active_task_count: 0,
            agents: vec![],
        };
        assert_eq!(format_title(&running_only), " ▶2");

        let with_pending = TrayState::Ready {
            summary: sample_summary(),
            active_tasks: vec![],
            hidden_active_task_count: 0,
            agents: vec![],
        };
        assert_eq!(format_title(&with_pending), " ?1 ▶2");

        let with_error = TrayState::Ready {
            summary: TraySummary {
                error_count: 2,
                ..sample_summary()
            },
            active_tasks: vec![],
            hidden_active_task_count: 0,
            agents: vec![],
        };
        assert_eq!(format_title(&with_error), " !2 ?1 ▶2");

        let error_only = TrayState::Ready {
            summary: TraySummary {
                running_count: 0,
                pending_approvals: 0,
                error_count: 1,
                ..sample_summary()
            },
            active_tasks: vec![],
            hidden_active_task_count: 0,
            agents: vec![],
        };
        assert_eq!(format_title(&error_only), " !1");
    }

    #[test]
    fn limits_title_to_15_characters_even_with_large_counts() {
        let ready = |pending_approvals| TrayState::Ready {
            summary: TraySummary {
                running_count: u32::MAX,
                pending_approvals,
                error_count: 100,
                ..sample_summary()
            },
            active_tasks: vec![],
            hidden_active_task_count: 0,
            agents: vec![],
        };
        assert_eq!(format_title(&ready(99)), " !99+ ?99 ▶99+");
        let rendered = render_tray(&ready(u32::MAX));
        assert_eq!(rendered.title, " !99+ ?99+ ▶99+");
        assert_eq!(rendered.title.chars().count(), 15);
        assert_eq!(
            rendered.tooltip,
            "Agents Office — 稼働中: 4294967295 / 承認待ち: 4294967295 / エラー: 100"
        );
    }

    #[test]
    fn prioritizes_error_icon_and_resets_when_attention_is_no_longer_needed() {
        let cache = TrayRenderCache::default();
        for (error_count, pending_approvals, expected) in [
            (1, 1, TrayIconStatus::Error),
            (0, 1, TrayIconStatus::Approval),
            (0, 0, TrayIconStatus::Normal),
        ] {
            let rendered = render_tray(&TrayState::Ready {
                summary: TraySummary {
                    error_count,
                    pending_approvals,
                    ..sample_summary()
                },
                active_tasks: vec![],
                hidden_active_task_count: 0,
                agents: vec![],
            });
            assert_eq!(rendered.icon, expected);
            assert!(cache.diff(&rendered).icon_changed);
            cache.store(rendered.clone());
            assert!(!cache.diff(&rendered).icon_changed);
        }
    }

    #[test]
    fn truncates_multibyte_text_safely_and_normalizes_whitespace() {
        assert_eq!(truncate_text("  短い\n名前  ", 10, "不明"), "短い 名前");
        assert_eq!(truncate_text("   ", 10, "不明"), "不明");
        assert_eq!(
            truncate_text("とても長い名前のエージェント太郎です", 14, "不明"),
            "とても長い名前のエージェン…"
        );
        assert_eq!(
            truncate_text("とても長い名前のエージェント太郎です", 14, "不明")
                .chars()
                .count(),
            14
        );
        assert_eq!(truncate_text("🌱🌱🌱🌱🌱", 3, "無題"), "🌱🌱…");
    }

    #[test]
    fn renders_empty_placeholders_when_ready_has_no_tasks_or_agents() {
        let state = TrayState::Ready {
            summary: TraySummary {
                slots_used: 0,
                slots_total: 4,
                running_count: 0,
                pending_approvals: 0,
                error_count: 0,
                running_tasks: 0,
                queued_tasks: 0,
                waiting_approval_tasks: 0,
            },
            active_tasks: vec![],
            hidden_active_task_count: 0,
            agents: vec![],
        };
        let rendered = render_tray(&state);
        assert_eq!(rendered.title, "");
        let labels: Vec<&str> = rendered
            .entries
            .iter()
            .filter_map(|entry| match entry {
                TrayMenuEntry::Item { label, .. } => Some(label.as_str()),
                TrayMenuEntry::Separator => None,
            })
            .collect();
        assert!(labels.contains(&"進行中のタスクはありません"));
        assert!(labels.contains(&"エージェントはいません"));
    }

    #[test]
    fn renders_loading_and_disconnected_menus_with_clickable_status_and_actions() {
        let loading = render_tray(&TrayState::Loading);
        assert_eq!(loading.title, "");
        assert_eq!(loading.tooltip, "Agents Office — 読み込み中…");
        assert_eq!(
            loading.entries[0],
            TrayMenuEntry::Item {
                id: "info:status".to_string(),
                label: "読み込み中…".to_string(),
                enabled: true,
            }
        );

        let offline = render_tray(&TrayState::Offline);
        assert_eq!(offline.title, "");
        assert_eq!(
            offline.tooltip,
            "Agents Office — サーバー未接続（オフライン）"
        );
        assert_eq!(
            offline.entries[0],
            TrayMenuEntry::Item {
                id: "info:status".to_string(),
                label: "サーバー未接続（オフライン）".to_string(),
                enabled: true,
            }
        );

        let reconnecting = render_tray(&TrayState::Reconnecting);
        assert_eq!(
            reconnecting.entries[0],
            TrayMenuEntry::Item {
                id: "info:status".to_string(),
                label: "サーバー未接続（再接続中…）".to_string(),
                enabled: true,
            }
        );
    }

    #[test]
    fn renders_ready_menu_with_summary_capped_tasks_agents_and_actions() {
        let active_tasks = (1..=6)
            .map(|i| TrayTaskItem {
                agent_name: format!("とても長い名前の担当者エージェント{i}"),
                title: format!("非常に長いタスクのタイトルをここに書いて省略を確認するテスト{i}"),
                status_label: if i == 1 {
                    "承認待ち".to_string()
                } else {
                    "実行中".to_string()
                },
            })
            .collect();

        let state = TrayState::Ready {
            summary: TraySummary {
                error_count: 1,
                ..sample_summary()
            },
            active_tasks,
            hidden_active_task_count: 2,
            agents: vec![
                TrayAgentItem {
                    display_name: "社長さん".to_string(),
                    activity_label: "承認待ち".to_string(),
                },
                TrayAgentItem {
                    display_name: "開発太郎".to_string(),
                    activity_label: "エラー".to_string(),
                },
            ],
        };

        let rendered = render_tray(&state);
        assert_eq!(rendered.title, " !1 ?1 ▶2");
        assert_eq!(
            rendered.tooltip,
            "Agents Office — 稼働中: 2 / 承認待ち: 1 / エラー: 1"
        );

        let labels: Vec<&str> = rendered
            .entries
            .iter()
            .filter_map(|entry| match entry {
                TrayMenuEntry::Item { label, .. } => Some(label.as_str()),
                TrayMenuEntry::Separator => None,
            })
            .collect();

        assert_eq!(labels[0], "稼働サマリー");
        assert_eq!(labels[1], "実行枠 2/4 · 実行中 1 · 待機中 3 · 承認待ち 1");
        assert_eq!(labels[2], "進行中のタスク");
        assert!(labels[3].starts_with("[承認待ち] "));
        assert!(labels[3].contains('…'));
        // 5 visible tasks (indices 3..=7), then overflow (2 hidden + 1 extra in slice = 3)
        assert_eq!(labels[8], "他3件");
        assert_eq!(labels[9], "エージェント");
        assert_eq!(labels[10], "社長さん — 承認待ち");
        assert_eq!(labels[11], "開発太郎 — エラー");
        assert_eq!(
            &labels[12..],
            &[
                "バーチャルオフィスを表示",
                "小さなオフィスモード切替",
                "新しい仕事を依頼…",
                "最新の状態に更新",
                "Agents Office を終了",
            ]
        );

        // Every info row is enabled and recognized as clickable to show the main window.
        for entry in &rendered.entries {
            if let TrayMenuEntry::Item { id, enabled, .. } = entry {
                if is_info_menu_id(id) {
                    assert!(enabled, "info entry {id} must be clickable");
                }
            }
        }
    }

    #[test]
    fn skips_rebuilding_when_rendered_tray_is_unchanged() {
        let cache = TrayRenderCache::default();
        let initial = render_tray(&TrayState::Loading);

        let first_diff = cache.diff(&initial);
        assert!(first_diff.any_changed());
        cache.store(initial.clone());

        let second_diff = cache.diff(&initial);
        assert!(!second_diff.any_changed());

        let changed_title_only = RenderedTray {
            title: " ▶1".to_string(),
            ..initial.clone()
        };
        let title_diff = cache.diff(&changed_title_only);
        assert!(title_diff.title_changed);
        assert!(!title_diff.tooltip_changed);
        assert!(!title_diff.menu_changed);
    }

    #[test]
    fn deserializes_typescript_camel_case_payloads() {
        let loading: TrayState = serde_json::from_str(r#"{"status":"loading"}"#).unwrap();
        assert_eq!(loading, TrayState::Loading);

        let reconnecting: TrayState = serde_json::from_str(r#"{"status":"reconnecting"}"#).unwrap();
        assert_eq!(reconnecting, TrayState::Reconnecting);

        let offline: TrayState = serde_json::from_str(r#"{"status":"offline"}"#).unwrap();
        assert_eq!(offline, TrayState::Offline);

        let ready_json = r#"{
            "status": "ready",
            "summary": {
                "slotsUsed": 2,
                "slotsTotal": 4,
                "runningCount": 2,
                "pendingApprovals": 1,
                "errorCount": 1,
                "runningTasks": 1,
                "queuedTasks": 0,
                "waitingApprovalTasks": 1
            },
            "activeTasks": [
                {"agentName": "社長さん", "title": "承認確認", "statusLabel": "承認待ち"}
            ],
            "hiddenActiveTaskCount": 0,
            "agents": [
                {"displayName": "社長さん", "activityLabel": "承認待ち"}
            ]
        }"#;
        let ready: TrayState = serde_json::from_str(ready_json).unwrap();
        assert_eq!(format_title(&ready), " !1 ?1 ▶2");
    }
}
