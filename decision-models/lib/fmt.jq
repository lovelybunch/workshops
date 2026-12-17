# Small formatting helpers for terminal tables.
def pad($n): tostring | if length < $n then . + (" " * ($n - length)) else .[0:$n] end;
def lpad($n): tostring | if length < $n then (" " * ($n - length)) + . else . end;
def f2: if . == null then "-" else (. * 100 | round) as $i
  | "\($i / 100 | floor).\(($i % 100) | tostring | if length < 2 then "0" + . else . end)" end;
def f3: if . == null then "-" else (. * 1000 | round) as $i
  | "\($i / 1000 | floor).\(($i % 1000) | tostring | ("00" + .) | .[-3:])" end;
def pct: if . == null then "-" else "\(. * 100 | round)%" end;
# A 20-character bar for the observed rate, with "|" where the model's
# stated probability would put it.
def bar($right; $said):
  [range(0; 20)] | map(
    if . == ([($said * 20 | floor), 19] | min) then "|"
    elif . < ($right * 20 | round) then "#" else "." end) | join("");

# rows | table([["header", "key", width], ...]): fixed-width text table.
def cell: if type == "number" then (if . == floor and . > 1 then tostring else f2 end) elif . == null then "" else tostring end;
def table($cols):
  ($cols | map(. as $c | $c[0] | pad($c[2] // 12)) | join("  ")),
  ($cols | map(. as $c | "-" * ($c[2] // 12)) | join("  ")),
  (.[] | . as $row | $cols | map(. as $c | $row[$c[1]] | cell | pad($c[2] // 12)) | join("  "));
