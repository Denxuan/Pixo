pub fn fitted_size(width: u32, height: u32, max_width: u32, max_height: u32) -> Option<(u32, u32)> {
    if width == 0 || height == 0 || max_width == 0 || max_height == 0 {
        return None;
    }
    if width <= max_width && height <= max_height {
        return Some((width, height));
    }
    let scale =
        (f64::from(max_width) / f64::from(width)).min(f64::from(max_height) / f64::from(height));
    let fitted_width = (f64::from(width) * scale).floor().max(1.0) as u32;
    let fitted_height = (f64::from(height) * scale).floor().max(1.0) as u32;
    Some((
        fitted_width.min(max_width).max(1),
        fitted_height.min(max_height).max(1),
    ))
}

pub fn centered_origin(
    origin_x: i32,
    origin_y: i32,
    monitor_width: u32,
    monitor_height: u32,
    image_width: u32,
    image_height: u32,
) -> (i32, i32) {
    let x = origin_x + (monitor_width.saturating_sub(image_width) / 2) as i32;
    let y = origin_y + (monitor_height.saturating_sub(image_height) / 2) as i32;
    (x, y)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_smaller_than_the_screen_keeps_its_pixels() {
        assert_eq!(fitted_size(800, 600, 2000, 1200), Some((800, 600)));
    }

    #[test]
    fn a_long_picture_fits_the_shorter_side() {
        assert_eq!(fitted_size(1000, 4000, 2000, 1000), Some((250, 1000)));
    }

    #[test]
    fn the_window_sits_in_the_middle_of_the_monitor() {
        assert_eq!(centered_origin(100, 40, 2000, 1000, 800, 600), (700, 240));
    }
}
