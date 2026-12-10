use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent, Wry,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_window_state::StateFlags;

struct AutostartItem(CheckMenuItem<Wry>);
struct ShortcutOk(bool);
struct UpdatesOn(bool);

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = app.emit("launcher-shown", ());
    }
}

fn toggle_main(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let in_front = window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false);
    if in_front {
        // The page plays the closing animation, then hides the window.
        let _ = app.emit("launcher-hide", ());
    } else {
        show_main(app);
    }
}

fn apply_autostart(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    let result = if enabled { manager.enable() } else { manager.disable() };
    // Show what Windows actually has, even if the change failed.
    let actual = manager.is_enabled().unwrap_or(false);
    let _ = app.state::<AutostartItem>().0.set_checked(actual);
    let _ = app.emit("autostart-changed", actual);
    result.map_err(|error| error.to_string())
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    apply_autostart(&app, enabled)
}

#[tauri::command]
fn shortcut_available(state: State<ShortcutOk>) -> bool {
    state.0
}

#[tauri::command]
fn updates_configured(state: State<UpdatesOn>) -> bool {
    state.0
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin: a second launch just shows the running widget.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        // Remember position and size, but never visibility: the app starts hidden.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::POSITION | StateFlags::SIZE)
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        toggle_main(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            get_autostart,
            set_autostart,
            shortcut_available,
            updates_configured
        ])
        .setup(|app| {
            // Updates stay off until a signing key and server are in tauri.conf.json.
            let updates = app.config().plugins.0.contains_key("updater");
            if updates {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            app.manage(UpdatesOn(updates));

            // Another program may own the shortcut; the tray still works then.
            let toggle = Shortcut::new(Some(Modifiers::CONTROL), Code::Space);
            let registered = app.global_shortcut().register(toggle);
            app.manage(ShortcutOk(registered.is_ok()));

            let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
            let autostart = CheckMenuItem::with_id(
                app,
                "autostart",
                "Start with Windows",
                true,
                app.autolaunch().is_enabled().unwrap_or(false),
                None::<&str>,
            )?;
            let menu = Menu::with_items(
                app,
                &[
                    &item("open", "Open Nuha Portal")?,
                    &item("refresh", "Refresh applications")?,
                    &item("settings", "Settings")?,
                    &autostart,
                    &item("logout", "Logout")?,
                    &item("exit", "Exit")?,
                ],
            )?;
            app.manage(AutostartItem(autostart));

            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("missing app icon").clone())
                .tooltip("Nuha Portal")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "refresh" => {
                        let _ = app.emit("tray-refresh", ());
                    }
                    "settings" => {
                        show_main(app);
                        let _ = app.emit("tray-settings", ());
                    }
                    "autostart" => {
                        let enabled = !app.autolaunch().is_enabled().unwrap_or(false);
                        if let Err(error) = apply_autostart(app, enabled) {
                            eprintln!("autostart: {error}");
                        }
                    }
                    "logout" => {
                        let _ = app.emit("tray-logout", ());
                    }
                    "exit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        // Closing (Alt+F4) hides to the tray so notifications keep working.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.app_handle().emit("launcher-hide", ());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
