use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, State, WindowEvent, Wry,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_window_state::StateFlags;

struct AutostartItem(CheckMenuItem<Wry>);
struct ShortcutOk(bool);
struct UpdatesOn(bool);
/// The launcher window is on screen (visible and not minimized).
fn portal_showing(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}

/// True while the notch is collapsed and click-through; a watcher then wakes it on hover.
struct NotchAsleep(AtomicBool);

const NOTCH_HOT_W: f64 = 170.0; // logical size of the area that wakes the collapsed notch
const NOTCH_HOT_H: f64 = 16.0;

/// A transparent window cannot receive hover while click-through, so the pointer is watched here.
fn watch_notch(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(40));
        if !app.state::<NotchAsleep>().0.load(Ordering::Relaxed) {
            continue;
        }
        let Some(window) = app.get_webview_window("notch") else { continue };
        // The notch steps aside while the launcher is open.
        if !window.is_visible().unwrap_or(false) || portal_showing(&app) {
            continue;
        }
        let (Ok(pos), Ok(size), Ok(cursor)) =
            (window.outer_position(), window.outer_size(), app.cursor_position())
        else {
            continue;
        };
        let scale = window.scale_factor().unwrap_or(1.0);
        let (hot_w, hot_h) = (NOTCH_HOT_W * scale, NOTCH_HOT_H * scale);
        let left = pos.x as f64 + (size.width as f64 - hot_w) / 2.0;
        if cursor.x >= left
            && cursor.x <= left + hot_w
            && cursor.y >= pos.y as f64
            && cursor.y <= pos.y as f64 + hot_h
        {
            app.state::<NotchAsleep>().0.store(false, Ordering::Relaxed);
            let _ = window.set_ignore_cursor_events(false);
            let _ = app.emit_to("notch", "notch-hover", ());
        }
    });
}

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

/// Shows, hides or resizes the top-centre "notch" bar. Sizes are logical pixels; the bar stays
/// glued to the top edge, centred on the primary monitor.
#[tauri::command]
fn set_notch(app: AppHandle, visible: bool, width: f64, height: f64) -> Result<(), String> {
    let window = app.get_webview_window("notch").ok_or("notch window missing")?;
    if !visible {
        return window.hide().map_err(|e| e.to_string());
    }
    let monitor = window
        .primary_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("no monitor")?;
    let scale = monitor.scale_factor();
    let (area, wide) = (monitor.position(), monitor.size().width as f64);
    window
        .set_size(tauri::LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    let x = area.x + ((wide - width * scale) / 2.0).round() as i32;
    window
        .set_position(PhysicalPosition::new(x, area.y))
        .map_err(|e| e.to_string())?;
    if !window.is_visible().unwrap_or(false) {
        window.show().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Collapsed: let clicks pass through the transparent window. Open: capture them.
#[tauri::command]
fn set_notch_asleep(app: AppHandle, state: State<NotchAsleep>, asleep: bool) {
    state.0.store(asleep, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("notch") {
        let _ = window.set_ignore_cursor_events(asleep);
    }
}

#[tauri::command]
fn portal_open(app: AppHandle) -> bool {
    portal_showing(&app)
}

#[tauri::command]
fn open_portal(app: AppHandle) {
    show_main(&app);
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
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        // Remember position and size, but never visibility: the app starts hidden.
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&["notch"]) // the bar positions itself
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
            updates_configured,
            set_notch,
            set_notch_asleep,
            open_portal,
            portal_open
        ])
        .setup(|app| {
            // Updates stay off until a signing key and server are in tauri.conf.json.
            let updates = app.config().plugins.0.contains_key("updater");
            if updates {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            app.manage(UpdatesOn(updates));
            app.manage(NotchAsleep(AtomicBool::new(false)));
            watch_notch(app.handle().clone());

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
