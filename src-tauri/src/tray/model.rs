use serde::Deserialize;
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraySummary {
    pub slots_used: u32,
    pub slots_total: u32,
    pub running_count: u32,
    pub pending_approvals: u32,
    pub error_count: u32,
    pub running_tasks: u32,
    pub queued_tasks: u32,
    pub waiting_approval_tasks: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayTaskItem {
    pub agent_name: String,
    pub title: String,
    pub status_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayAgentItem {
    pub display_name: String,
    pub activity_label: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum TrayState {
    Loading,
    Reconnecting,
    Offline,
    #[serde(rename_all = "camelCase")]
    Ready {
        summary: TraySummary,
        active_tasks: Vec<TrayTaskItem>,
        hidden_active_task_count: u32,
        agents: Vec<TrayAgentItem>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TrayMenuEntry {
    Item {
        id: String,
        label: String,
        enabled: bool,
    },
    Separator,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderedTray {
    pub title: String,
    pub tooltip: String,
    pub icon: TrayIconStatus,
    pub entries: Vec<TrayMenuEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayIconStatus {
    Normal,
    Approval,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrayRenderDiff {
    pub title_changed: bool,
    pub tooltip_changed: bool,
    pub icon_changed: bool,
    pub menu_changed: bool,
}

impl TrayRenderDiff {
    pub fn any_changed(self) -> bool {
        self.title_changed || self.tooltip_changed || self.icon_changed || self.menu_changed
    }
}

#[derive(Default)]
pub struct TrayRenderCache {
    last: Mutex<Option<RenderedTray>>,
}

impl TrayRenderCache {
    pub fn diff(&self, next: &RenderedTray) -> TrayRenderDiff {
        let guard = self.last.lock().unwrap_or_else(|err| err.into_inner());
        match guard.as_ref() {
            None => TrayRenderDiff {
                title_changed: true,
                tooltip_changed: true,
                icon_changed: true,
                menu_changed: true,
            },
            Some(prev) => TrayRenderDiff {
                title_changed: prev.title != next.title,
                tooltip_changed: prev.tooltip != next.tooltip,
                icon_changed: prev.icon != next.icon,
                menu_changed: prev.entries != next.entries,
            },
        }
    }

    /// The menu entries last shown, for rebuilding the menu without new state.
    pub fn entries(&self) -> Option<Vec<TrayMenuEntry>> {
        let guard = self.last.lock().unwrap_or_else(|err| err.into_inner());
        guard.as_ref().map(|rendered| rendered.entries.clone())
    }

    pub fn store(&self, next: RenderedTray) {
        let mut guard = self.last.lock().unwrap_or_else(|err| err.into_inner());
        *guard = Some(next);
    }
}
