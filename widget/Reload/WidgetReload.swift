import WidgetKit

@_cdecl("agents_office_reload_widgets")
public func reloadWidgets() {
    WidgetCenter.shared.reloadAllTimelines()
}
