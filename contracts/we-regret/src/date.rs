//! Reads the Date header of an email (RFC 5322, section 3.3).

/// The longest value that the circuit extracts.
pub const MAX_LEN: usize = 62;

const MONTHS: [&[u8]; 12] = [
    b"Jan", b"Feb", b"Mar", b"Apr", b"May", b"Jun", b"Jul", b"Aug", b"Sep", b"Oct", b"Nov", b"Dec",
];

/// Seconds since 1970 for `[Wed, ]23 Dec 2026 20:20[:05] -0500[ (comment)]`.
/// Any other form is refused, because a wrong reading could release a payment.
pub fn parse(text: &[u8]) -> Option<u64> {
    let mut words = text.split(|&byte| byte == b' ');
    let mut word = words.next()?;
    if word.len() == 4 && word[3] == b',' {
        word = words.next()?;
    }
    let day = number(word, 1, 2)?;
    let name = words.next()?;
    let month = MONTHS.iter().position(|&month| month == name)? as i64 + 1;
    let year = number(words.next()?, 4, 4)?;
    if year < 1970 || day < 1 || day > days_in(year, month) {
        return None;
    }

    let mut clock = words.next()?.split(|&byte| byte == b':');
    let hour = number(clock.next()?, 2, 2)?;
    let minute = number(clock.next()?, 2, 2)?;
    let second = match clock.next() {
        Some(second) => number(second, 2, 2)?,
        None => 0,
    };
    if clock.next().is_some() || hour > 23 || minute > 59 || second > 60 {
        return None;
    }

    let offset = zone(words.next()?)?;
    if words.next().is_some_and(|rest| rest.first() != Some(&b'(') || text.last() != Some(&b')')) {
        return None;
    }
    let seconds = days_since_1970(year, month, day) * 86_400 + hour * 3_600 + minute * 60 + second;
    u64::try_from(seconds - offset).ok()
}

fn number(word: &[u8], min: usize, max: usize) -> Option<i64> {
    if word.len() < min || word.len() > max || !word.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(word.iter().fold(0, |all, digit| all * 10 + i64::from(digit - b'0')))
}

/// Seconds to subtract to get to UTC.
fn zone(word: &[u8]) -> Option<i64> {
    let (sign, digits) = match word {
        b"GMT" | b"UTC" | b"UT" => return Some(0),
        [b'+', digits @ ..] => (1, digits),
        [b'-', digits @ ..] => (-1, digits),
        _ => return None,
    };
    let value = number(digits, 4, 4)?;
    let (hours, minutes) = (value / 100, value % 100);
    (hours <= 14 && minutes <= 59).then_some(sign * (hours * 3_600 + minutes * 60))
}

fn days_in(year: i64, month: i64) -> i64 {
    match month {
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Counts from March, so the leap day is the last one of its year.
fn days_since_1970(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let day_of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    year * 365 + year / 4 - year / 100 + year / 400 + day_of_year - 719_468
}
