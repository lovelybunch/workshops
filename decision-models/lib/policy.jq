# Policy: turn normalized answers into bands. Pure functions of an answer and
# its thresholds (policy/thresholds.json), so the same probabilities always
# give the same action, and a threshold change is a reviewed diff.
#
#   auto     act on the answer without a person
#   review   a person confirms the suggested answer
#   abstain  no suggestion: a person decides from scratch (choice questions)

def answer($name): first(.answers[] | select(.name == $name));

# Choice: the top probability decides. The fallback option ("other") is never
# automated: it exists so the model can say "a person should read this".
def choice_band($t):
  if .answer == $t.fallback then (if .confidence >= $t.review then "review" else "abstain" end)
  elif .confidence >= $t.auto then "auto"
  elif .confidence >= $t.review then "review"
  else "abstain" end;

# Yes/no: confident either way is automatable; the middle goes to a person.
def predicate_band($t):
  .probabilities.yes as $p
  | if $p >= $t.yes or $p <= $t.no then "auto" else "review" end;

# Ordered score: the top level must be probable enough.
def score_band($t): if .confidence >= $t.auto then "auto" else "review" end;

def band($t):
  if $t.type == "choice" then choice_band($t)
  elif $t.type == "predicate" then predicate_band($t)
  else score_band($t) end;

# The expected level of an ordered score, 0 .. n-1: more stable than the top level.
def expected_level($order):
  . as $a | [$order | to_entries[] | .key * ($a.probabilities[.value] // 0)] | add;

# The worst of several bands.
def worst_band: if any(. == "abstain") then "abstain" elif any(. == "review") then "review" else "auto" end;

# A short, deterministic pseudo-random number in [0, 100) from a string, for
# reproducible sampling (the audit sample in exercise 04).
def hash100: explode | to_entries | map((.key + 7) * .value * 31) | add % 100;

# Page text without the freshness banner exercise 03 writes: judge the page,
# not our own note on it.
def unbanner: gsub("<!-- freshness-banner -->[^<]*<!-- /freshness-banner -->\\s*"; "");
