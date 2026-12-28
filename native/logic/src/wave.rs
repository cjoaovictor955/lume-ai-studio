//! The two animated layers share one grid. Evaluate trigonometry once per
//! sample or strand, outside the hot loop, and transfer all points together.
use std::f64::consts::TAU;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn wave_mesh(detailed: bool) -> Vec<f32> {
    let samples = if detailed { 192 } else { 144 };
    let curve: Vec<_> = (0..samples)
        .map(|i| {
            let t = TAU * i as f64 / samples as f64;
            (
                t.sin_cos(),
                (3. * t).sin_cos(),
                90. + 46. * (2. * t + 0.22).sin(),
            )
        })
        .collect();
    let mut points = Vec::with_capacity(96 * samples * 2);
    for line in 0..96 {
        let twist = TAU * line as f64 / 96.;
        let (s, c) = twist.sin_cos();
        let (a, b) = (0.8 * twist).sin_cos();
        let origin = 288. + 14. * s;
        for &((sin, cos), (s3, c3), base) in &curve {
            let x = origin + (158. + 24. * (c3 * c - s3 * s)) * cos;
            let y = base + 22. * (s3 * c + c3 * s) - 13. * (cos * b - sin * a);
            points.extend([x as f32, y as f32]);
        }
    }
    points
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_resolutions_preserve_every_point_of_the_original_curve() {
        for (detailed, samples) in [(false, 144), (true, 192)] {
            let points = wave_mesh(detailed);
            assert_eq!(points.len(), 96 * samples * 2);
            for (i, xy) in points.as_chunks::<2>().0.iter().enumerate() {
                let t = TAU * (i % samples) as f64 / samples as f64;
                let p = TAU * (i / samples) as f64 / 96.;
                let x = 288. + (158. + 24. * (3. * t + p).cos()) * t.cos() + 14. * p.sin();
                let y = 90. + 46. * (2. * t + 0.22).sin() + 22. * (3. * t + p).sin()
                    - 13. * (t + 0.8 * p).cos();
                assert!((x - f64::from(xy[0])).abs() < 0.00002);
                assert!((y - f64::from(xy[1])).abs() < 0.00002);
            }
        }
    }
}
