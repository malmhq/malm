# Shared by action/run.sh and .github/scripts/release-check.sh.

# Keeps a server value from breaking a Markdown table or adding markup.
def safe: tostring | gsub("[|`<>\\[\\]\r\n]"; " ");

# Passed out of all trials of one point or run; "-" when there is none.
def cell:
  if . == null then "-"
  else (.total - .passed - .failed) as $missing
    | "\(.passed)/\(.total)" + (if $missing > 0 then " (\($missing) no verdict)" else "" end)
  end;
