//! Which display the user is on, and where the notch and the launcher belong on it.
//!
//! Everything here is in "desktop units", the one coordinate space all displays share: points on
//! macOS, physical pixels on Windows. Tauri's own "physical" values cannot be compared on macOS:
//! the cursor comes scaled by the primary display, a monitor by itself, a window by its display.

use tauri::{AppHandle, LogicalPosition, PhysicalPosition, WebviewWindow};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    /// From one of Tauri's physical rectangles; `divisor` is the scale it was multiplied by.
    pub fn from_physical(x: i32, y: i32, w: u32, h: u32, divisor: f64) -> Self {
        Rect { x: x as f64 / divisor, y: y as f64 / divisor, w: w as f64 / divisor, h: h as f64 / divisor }
    }

    pub fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }
}

/// The display containing the point.
pub fn index_at(displays: &[Rect], x: f64, y: f64) -> Option<usize> {
    displays.iter().position(|display| display.contains(x, y))
}

/// Top-left corner that centres a `w` x `h` window in `area`, never starting outside it.
pub fn centred(area: Rect, w: f64, h: f64) -> (f64, f64) {
    (area.x + ((area.w - w) / 2.0).max(0.0).round(), area.y + ((area.h - h) / 2.0).max(0.0).round())
}

/// One connected display.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Display {
    pub bounds: Rect,
    /// The part not taken by the menu bar, Dock or taskbar.
    pub work: Rect,
    /// Desktop units per logical pixel: 1 on macOS, the display's scale factor on Windows.
    pub unit: f64,
}

/// What Tauri's physical values for something at `scale` must be divided by.
fn divisor(scale: f64) -> f64 {
    if cfg!(target_os = "macos") { scale } else { 1.0 }
}

pub fn all(app: &AppHandle) -> Vec<Display> {
    let monitors = app.available_monitors().unwrap_or_default();
    monitors
        .iter()
        .map(|monitor| {
            let scale = monitor.scale_factor();
            let by = divisor(scale);
            let (at, size, work) = (monitor.position(), monitor.size(), monitor.work_area());
            Display {
                bounds: Rect::from_physical(at.x, at.y, size.width, size.height, by),
                work: Rect::from_physical(work.position.x, work.position.y, work.size.width, work.size.height, by),
                unit: scale / by,
            }
        })
        .collect()
}

/// The display the pointer is on.
pub fn under_cursor(app: &AppHandle) -> Option<Display> {
    let cursor = cursor(app)?;
    let displays = all(app);
    let bounds: Vec<Rect> = displays.iter().map(|d| d.bounds).collect();
    index_at(&bounds, cursor.0, cursor.1).map(|i| displays[i])
}

pub fn cursor(app: &AppHandle) -> Option<(f64, f64)> {
    let at = app.cursor_position().ok()?;
    let primary = app.primary_monitor().ok()??;
    let by = divisor(primary.scale_factor());
    Some((at.x / by, at.y / by))
}

pub fn window_rect(window: &WebviewWindow) -> Option<Rect> {
    let (at, size) = (window.outer_position().ok()?, window.outer_size().ok()?);
    let by = divisor(window.scale_factor().ok()?);
    Some(Rect::from_physical(at.x, at.y, size.width, size.height, by))
}

pub fn move_to(window: &WebviewWindow, x: f64, y: f64) -> tauri::Result<()> {
    if cfg!(target_os = "macos") {
        window.set_position(LogicalPosition::new(x, y))
    } else {
        window.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A 14" MacBook (1512x982 points at 2x) with a 1080p monitor (1x) to its right.
    fn macbook() -> Rect {
        Rect::from_physical(0, 0, 3024, 1964, 2.0)
    }
    fn external() -> Rect {
        Rect::from_physical(1512, 0, 1920, 1080, 1.0)
    }

    #[test]
    fn mixed_scales_share_one_space() {
        assert_eq!(macbook(), Rect { x: 0.0, y: 0.0, w: 1512.0, h: 982.0 });
        assert_eq!(external(), Rect { x: 1512.0, y: 0.0, w: 1920.0, h: 1080.0 });
    }

    #[test]
    fn cursor_on_external_is_not_mistaken_for_macbook() {
        // Tauri reports this cursor as (4000, 600): points times the MacBook's 2x.
        let displays = [macbook(), external()];
        assert_eq!(index_at(&displays, 4000.0 / 2.0, 600.0 / 2.0), Some(1));
        assert_eq!(index_at(&displays, 700.0, 300.0), Some(0));
    }

    #[test]
    fn shared_edge_belongs_to_one_display() {
        let displays = [macbook(), external()];
        assert_eq!(index_at(&displays, 1511.9, 10.0), Some(0));
        assert_eq!(index_at(&displays, 1512.0, 10.0), Some(1));
    }

    #[test]
    fn display_left_of_primary_has_negative_coordinates() {
        let displays = [macbook(), Rect { x: -1920.0, y: 0.0, w: 1920.0, h: 1080.0 }];
        assert_eq!(index_at(&displays, -5.0, 10.0), Some(1));
    }

    #[test]
    fn point_off_every_display() {
        assert_eq!(index_at(&[macbook()], 9000.0, 9000.0), None);
    }

    #[test]
    fn centres_on_the_given_display() {
        assert_eq!(centred(external(), 420.0, 560.0), (2262.0, 260.0));
    }

    #[test]
    fn oversized_window_stays_at_the_top_left() {
        assert_eq!(centred(external(), 2500.0, 1500.0), (1512.0, 0.0));
    }
}
