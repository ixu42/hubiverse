# Repository instructions

## Git commit attribution

Whenever Codex contributes to a commit, preserve the user's configured Git author identity and append the following trailer to the commit message, separated from the message body by a blank line:

```text
Co-authored-by: Codex <noreply@openai.com>
```

Apply this rule to every future Codex-assisted commit. Do not duplicate the trailer if it is already present. Do not rewrite existing commits or force-push to add attribution retroactively.
