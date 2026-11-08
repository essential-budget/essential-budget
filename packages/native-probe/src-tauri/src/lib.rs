/// Identify the deliberately disposable native fixture before using its data.
pub fn validate_marker(marker: &str) -> Result<(), &'static str> {
    if marker == "essential-budget-native-probe-v1" {
        Ok(())
    } else {
        Err("Missing disposable native-probe marker")
    }
}

#[cfg(test)]
#[path = "marker.tests.rs"]
mod tests;
