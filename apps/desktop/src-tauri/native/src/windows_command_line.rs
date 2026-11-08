//! Bounded UTF-16 command-line encoding for an explicit native application path.
const INVALID: &str = "Invalid native process arguments";

pub fn windows_command_line(
    application: &[u16],
    arguments: &[Vec<u16>],
) -> Result<Vec<u16>, &'static str> {
    if application.is_empty()
        || application.len() > 32764
        || application.iter().any(|unit| matches!(*unit, 0 | 34))
    {
        return Err(INVALID);
    }
    // argv[0] has the CRT's special filename rules. The actual application is
    // also supplied separately to CreateProcessAsUserW, never searched by shell.
    let mut result = Vec::from([34]);
    result.extend_from_slice(application);
    result.push(34);
    for argument in arguments {
        if argument.len() > 32764 || argument.contains(&0) {
            return Err(INVALID);
        }
        result.extend([32, 34]);
        let mut slashes = 0;
        for unit in argument {
            if *unit == 92 {
                slashes += 1;
            } else {
                result.extend(std::iter::repeat_n(
                    92,
                    if *unit == 34 {
                        slashes * 2 + 1
                    } else {
                        slashes
                    },
                ));
                slashes = 0;
                result.push(*unit);
            }
        }
        result.extend(std::iter::repeat_n(92, slashes * 2));
        result.push(34);
        if result.len() > 32766 {
            return Err(INVALID);
        }
    }
    result.push(0);
    Ok(result)
}

#[cfg(test)]
#[path = "windows_command_line.tests.rs"]
mod tests;
