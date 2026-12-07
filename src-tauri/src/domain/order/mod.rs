pub mod price_calculator;
const ID_JUMP: i64 = 10;
pub fn next_after_past(highest: i64) -> i64 {
    if highest <= 0 {
        return 0;
    }
    (highest + ID_JUMP + ID_JUMP - 1) / ID_JUMP * ID_JUMP
}
