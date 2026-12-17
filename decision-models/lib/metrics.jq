# Calibration and selective-prediction metrics over rows of
#   {p: <predicted probability of the outcome>, y: 0|1, w: <weight>}
# Weights let an audit sample stand in for the traffic it was drawn from.

def wsum(f): map(f) | add // 0;
def wmean(f): (wsum(.w)) as $w | if $w == 0 then null else wsum(.w * f) / $w end;

# Brier score: mean squared gap between probability and outcome. 0 is perfect;
# always saying 0.5 scores 0.25.
def brier: wmean((.p - .y) * (.p - .y));

# Reliability table: k equal-width bins. "said" is the mean probability in the
# bin, "right" the observed rate. A calibrated model has said == right.
def reliability($k):
  group_by([(.p * $k | floor), $k - 1] | min)
  | map(([(.[0].p * $k | floor), $k - 1] | min) as $b
        | {lo: ($b / $k), hi: (($b + 1) / $k), n: length, w: wsum(.w),
           said: wmean(.p), right: wmean(.y)}
        | .gap = (.said - .right));

# Expected calibration error: weighted mean |said - right| over the bins.
def ece($k): reliability($k) | (wsum(.w * (if .gap < 0 then -.gap else .gap end))) / (wsum(.w) | if . == 0 then 1 else . end);

# Of the rows at or above threshold t: how many, how much of the traffic,
# and how often right.
def at_or_above($t; $total_w):
  map(select(.p >= $t)) | {t: $t, n: length, coverage: (wsum(.w) / $total_w), precision: wmean(.y)};

# The lowest threshold whose precision meets the target, with at least min_n
# rows above it: "how much can we automate at this precision?"
def tune_upper($target; $min_n):
  wsum(.w) as $tw | . as $rows
  | [$rows[].p] | unique
  | map(. as $t | $rows | at_or_above($t; $tw))
  | map(select(.n >= $min_n and .precision != null and .precision >= $target))
  | min_by(.t) // null;

# The highest threshold at or below which the outcome rate stays under
# max_rate, with at least min_n rows: "below this, saying no is safe".
def tune_lower($max_rate; $min_n):
  wsum(.w) as $tw | . as $rows
  | [$rows[].p] | unique
  | map(. as $t | $rows | map(select(.p <= $t))
        | {t: $t, n: length, coverage: (wsum(.w) / $tw), rate: wmean(.y)})
  | map(select(.n >= $min_n and .rate <= $max_rate))
  | max_by(.t) // null;
