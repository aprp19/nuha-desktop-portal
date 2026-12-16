mod displays;

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent, Wry,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_window_state::StateFlags;

struct AutostartItem(CheckMenuItem<Wry>);
struct UpdatesOn(bool);

/// The global shortcut that shows or hides the launcher, as the user typed it ("Alt+Space").
struct ShortcutCfg {
    accelerator: Mutex<String>,
    registered: AtomicBool,
}

#[derive(serde::Serialize)]
struct ShortcutInfo {
    accelerator: String,
    registered: bool,
    default: String,
}

/// Ctrl+Space is taken by the input source switcher on macOS, so Alt+Space is the default there.
fn default_shortcut() -> &'static str {
    if cfg!(target_os = "macos") { "Alt+Space" } else { "Ctrl+Space" }
}

fn shortcut_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("shortcut.txt"))
}

/// The saved shortcut, or the default if none was saved or the file no longer parses.
fn load_shortcut(app: &AppHandle) -> String {
    shortcut_file(app)
        .and_then(|file| std::fs::read_to_string(file).ok())
        .map(|text| text.trim().to_owned())
        .filter(|text| text.parse::<Shortcut>().is_ok())
        .unwrap_or_else(|| default_shortcut().to_owned())
}

fn save_shortcut(app: &AppHandle, accelerator: &str) -> Result<(), String> {
    let file = shortcut_file(app).ok_or("no settings folder")?;
    if accelerator == default_shortcut() {
        let _ = std::fs::remove_file(file); // nothing to remember
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(file, accelerator).map_err(|e| e.to_string())
}

/// Registers the shortcut unless it already is; false when another program owns it.
fn register_shortcut(app: &AppHandle, accelerator: &str) -> bool {
    let Ok(shortcut) = accelerator.parse::<Shortcut>() else { return false };
    let keys = app.global_shortcut();
    keys.is_registered(shortcut) || keys.register(shortcut).is_ok()
}

fn unregister_shortcut(app: &AppHandle, accelerator: &str) {
    if let Ok(shortcut) = accelerator.parse::<Shortcut>() {
        let _ = app.global_shortcut().unregister(shortcut);
    }
}

fn shortcut_info(state: &ShortcutCfg) -> ShortcutInfo {
    ShortcutInfo {
        accelerator: state.accelerator.lock().unwrap().clone(),
        registered: state.registered.load(Ordering::Relaxed),
        default: default_shortcut().to_owned(),
    }
}

/// The launcher window is on screen (visible and not minimized).
fn portal_showing(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
}

/// True while the notch is collapsed and click-through; a watcher then wakes it on hover.
struct NotchAsleep(AtomicBool);

/// Logical width and height of the area that wakes the collapsed notch.
struct NotchHot(Mutex<(f64, f64)>);

const NOTCH_HOT: (f64, f64) = (170.0, 16.0);

/// A transparent window cannot receive hover while click-through, so the pointer is watched here.
fn watch_notch(app: AppHandle) {
    std::thread::spawn(move || for tick in 0u64.. {
        std::thread::sleep(Duration::from_millis(40));
        if !app.state::<NotchAsleep>().0.load(Ordering::Relaxed) {
            continue;
        }
        let Some(window) = app.get_webview_window("notch") else { continue };
        // The notch steps aside while the launcher is open.
        if !window.is_visible().unwrap_or(false) || portal_showing(&app) {
            continue;
        }
        // The bar follows the pointer to whichever display it is on; a few checks a second is plenty.
        if tick % 6 == 0 {
            if let Some(display) = displays::under_cursor(&app) {
                if *app.state::<NotchDisplay>().0.lock().unwrap() != Some(display) {
                    match place_notch(&app, &window, display) {
                        Ok(inset) => {
                            let _ = app.emit_to("notch", "notch-inset", inset);
                        }
                        Err(error) => eprintln!("notch: could not move to the other display: {error}"),
                    }
                    continue;
                }
            }
        }
        let Some(display) = *app.state::<NotchDisplay>().0.lock().unwrap() else { continue };
        let (Some(frame), Some(cursor)) = (displays::window_rect(&window), displays::cursor(&app))
        else {
            continue;
        };
        let (w, h) = *app.state::<NotchHot>().0.lock().unwrap();
        let (hot_w, hot_h) = (w * display.unit, h * display.unit);
        let hot = displays::Rect { x: frame.x + (frame.w - hot_w) / 2.0, y: frame.y, w: hot_w, h: hot_h };
        if hot.contains(cursor.0, cursor.1) {
            app.state::<NotchAsleep>().0.store(false, Ordering::Relaxed);
            let _ = window.set_ignore_cursor_events(false);
            let _ = app.emit_to("notch", "notch-hover", ());
        }
    });
}

/// The display to move the launcher to: the pointer's, unless the launcher is already on it.
fn display_to_move_to(app: &AppHandle, window: &tauri::WebviewWindow) -> Option<displays::Display> {
    let target = displays::under_cursor(app)?;
    let frame = displays::window_rect(window)?;
    let here = target.bounds.contains(frame.x + frame.w / 2.0, frame.y + frame.h / 2.0);
    (!here).then_some(target)
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if let Some(display) = display_to_move_to(app, &window) {
            if let (Ok(size), Ok(scale)) = (window.outer_size(), window.scale_factor()) {
                let size = size.to_logical::<f64>(scale);
                let (x, y) = displays::centred(display.work, size.width * display.unit, size.height * display.unit);
                let _ = displays::move_to(&window, x, y);
            }
        }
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
    if in_front && display_to_move_to(app, &window).is_none() {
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
fn get_shortcut(state: State<ShortcutCfg>) -> ShortcutInfo {
    shortcut_info(&state)
}

/// Switches to a new shortcut. The old one keeps working if the new one cannot be registered.
#[tauri::command]
fn set_shortcut(
    app: AppHandle,
    state: State<ShortcutCfg>,
    accelerator: String,
) -> Result<ShortcutInfo, String> {
    accelerator.parse::<Shortcut>().map_err(|_| "That is not a valid shortcut.")?;
    let old = state.accelerator.lock().unwrap().clone();
    unregister_shortcut(&app, &old);
    if !register_shortcut(&app, &accelerator) {
        let restored = register_shortcut(&app, &old);
        state.registered.store(restored, Ordering::Relaxed);
        return Err("Another program already uses that shortcut.".into());
    }
    save_shortcut(&app, &accelerator)?;
    *state.accelerator.lock().unwrap() = accelerator;
    state.registered.store(true, Ordering::Relaxed);
    Ok(shortcut_info(&state))
}

#[tauri::command]
fn reset_shortcut(app: AppHandle, state: State<ShortcutCfg>) -> Result<ShortcutInfo, String> {
    set_shortcut(app, state, default_shortcut().to_owned())
}

/// While the settings page records a new combination, the current shortcut must not fire.
#[tauri::command]
fn pause_shortcut(app: AppHandle, state: State<ShortcutCfg>, paused: bool) {
    let accelerator = state.accelerator.lock().unwrap().clone();
    if paused {
        unregister_shortcut(&app, &accelerator);
    } else {
        state.registered.store(register_shortcut(&app, &accelerator), Ordering::Relaxed);
    }
}

/// The display the bar was last placed on.
struct NotchDisplay(Mutex<Option<displays::Display>>);

const NOTCH_WINDOW: (f64, f64) = (720.0, 330.0); // replaced by the page's own size in set_notch
struct NotchSize(Mutex<(f64, f64)>);

/// Puts the bar at the top centre of `display`. Returns how many logical pixels at the top of the
/// bar a MacBook's camera housing may cover (0 elsewhere).
fn place_notch(app: &AppHandle, window: &tauri::WebviewWindow, display: displays::Display) -> tauri::Result<f64> {
    let (width, height) = *app.state::<NotchSize>().0.lock().unwrap();
    let x = display.bounds.x + ((display.bounds.w - width * display.unit) / 2.0).round();
    // Moved first, so the size is applied at the new display's scale, then again for the new size.
    displays::move_to(window, x, display.bounds.y)?;
    window.set_size(tauri::LogicalSize::new(width, height))?;
    displays::move_to(window, x, display.bounds.y)?;
    *app.state::<NotchDisplay>().0.lock().unwrap() = Some(display);
    // Displays with a camera housing have a taller menu bar (32pt or more, against about 24).
    let menu_bar = display.work.y - display.bounds.y;
    Ok(if cfg!(target_os = "macos") && menu_bar >= 32.0 { menu_bar } else { 0.0 })
}

/// Shows, hides or resizes the top-centre "notch" bar. Sizes are logical pixels; the bar stays
/// glued to the top edge, centred on the display the pointer is on. Returns how many logical pixels at the
/// top of the bar a MacBook's camera housing may cover (0 elsewhere).
#[tauri::command]
fn set_notch(app: AppHandle, visible: bool, width: f64, height: f64) -> Result<f64, String> {
    let window = app.get_webview_window("notch").ok_or("notch window missing")?;
    if !visible {
        return window.hide().map(|_| 0.0).map_err(|e| e.to_string());
    }
    *app.state::<NotchSize>().0.lock().unwrap() = (width, height);
    let display = displays::under_cursor(&app)
        .or_else(|| displays::all(&app).into_iter().next())
        .ok_or("no monitor")?;
    #[cfg(target_os = "macos")]
    raise_above_menu_bar(&window);
    let inset = place_notch(&app, &window, display).map_err(|e| e.to_string())?;
    if !window.is_visible().unwrap_or(false) {
        window.show().map_err(|e| e.to_string())?;
    }
    Ok(inset)
}

/// "Always on top" is still below the macOS menu bar, so the bar needs a higher window level.
#[cfg(target_os = "macos")]
fn raise_above_menu_bar(window: &tauri::WebviewWindow) {
    const STATUS_WINDOW_LEVEL: isize = 25; // NSStatusWindowLevel; the menu bar is at 24
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(ns_window) = target.ns_window() {
            let ns_window = ns_window.cast::<objc2::runtime::AnyObject>();
            // SAFETY: Tauri returns this window's live NSWindow, and this runs on the main thread.
            let _: () = unsafe { objc2::msg_send![ns_window, setLevel: STATUS_WINDOW_LEVEL] };
        }
    });
}

/// Lets the window appear over another app's full-screen Space. "Visible on all workspaces" only
/// covers ordinary desktops.
#[cfg(target_os = "macos")]
fn show_over_fullscreen_apps(window: &tauri::WebviewWindow) {
    const CAN_JOIN_ALL_SPACES: usize = 1 << 0;
    const FULL_SCREEN_AUXILIARY: usize = 1 << 8;
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        if let Ok(ns_window) = target.ns_window() {
            let ns_window = ns_window.cast::<objc2::runtime::AnyObject>();
            // SAFETY: Tauri returns this window's live NSWindow, and this runs on the main thread.
            unsafe {
                let current: usize = objc2::msg_send![ns_window, collectionBehavior];
                let wanted = current | CAN_JOIN_ALL_SPACES | FULL_SCREEN_AUXILIARY;
                let _: () = objc2::msg_send![ns_window, setCollectionBehavior: wanted];
            }
        }
    });
}

/// Collapsed: let clicks pass through the transparent window. Open: capture them.
#[tauri::command]
fn set_notch_asleep(app: AppHandle, state: State<NotchAsleep>, asleep: bool) {
    state.0.store(asleep, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("notch") {
        let _ = window.set_ignore_cursor_events(asleep);
    }
}

/// The collapsed notch grows when it shows something beside the camera; all of it must wake it.
#[tauri::command]
fn set_notch_hot(state: State<NotchHot>, width: f64, height: f64) {
    *state.0.lock().unwrap() = (width.max(NOTCH_HOT.0), height.max(NOTCH_HOT.1));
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
        .plugin(tauri_plugin_process::init())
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
            get_shortcut,
            set_shortcut,
            reset_shortcut,
            pause_shortcut,
            updates_configured,
            set_notch,
            set_notch_asleep,
            set_notch_hot,
            open_portal,
            portal_open
        ])
        .setup(|app| {
            // A tray widget: no Dock icon or menu bar of its own on macOS.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            #[cfg(target_os = "macos")]
            for window in app.webview_windows().values() {
                show_over_fullscreen_apps(window);
            }

            // The page is translucent; the blur behind it is native: acrylic on Windows, a dark
            // vibrancy with rounded corners on macOS (which has no acrylic).
            if let Some(window) = app.get_webview_window("main") {
                use tauri::window::{Effect, EffectsBuilder};
                let effects = if cfg!(target_os = "macos") {
                    EffectsBuilder::new().effect(Effect::HudWindow).radius(12.0).build()
                } else {
                    EffectsBuilder::new().effect(Effect::Acrylic).build()
                };
                let _ = window.set_effects(effects);
            }

            // Updates stay off until a signing key and server are in tauri.conf.json.
            let updates = app.config().plugins.0.contains_key("updater");
            if updates {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            app.manage(UpdatesOn(updates));
            app.manage(NotchAsleep(AtomicBool::new(false)));
            app.manage(NotchHot(Mutex::new(NOTCH_HOT)));
            app.manage(NotchDisplay(Mutex::new(None)));
            app.manage(NotchSize(Mutex::new(NOTCH_WINDOW)));
            watch_notch(app.handle().clone());

            // Another program may own the shortcut; the tray still works then.
            let accelerator = load_shortcut(app.handle());
            let registered = register_shortcut(app.handle(), &accelerator);
            app.manage(ShortcutCfg {
                accelerator: Mutex::new(accelerator),
                registered: AtomicBool::new(registered),
            });

            // The Run entry stores an exe path, and "enabled" only means an entry exists. Rewrite it
            // so a moved or reinstalled app (or an entry left by a dev build) cannot point elsewhere.
            // Skipped in dev builds so they never claim the entry for the debug binary.
            if !cfg!(debug_assertions) {
                let manager = app.autolaunch();
                if manager.is_enabled().unwrap_or(false) {
                    if let Err(error) = manager.enable() {
                        eprintln!("autostart: could not refresh the startup entry: {error}");
                    }
                }
            }

            let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
            let autostart = CheckMenuItem::with_id(
                app,
                "autostart",
                if cfg!(target_os = "macos") { "Start at login" } else { "Start with Windows" },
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
