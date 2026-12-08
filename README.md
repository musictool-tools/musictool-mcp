# MUSICTOOL Agent Kit

Generate and edit songs, write lyrics, split stems, and clean vocals from your terminal or MCP client. Find songs in your MUSICTOOL Library and separated tracks in the Stem Separator history.

Create or manage an API key at [musictool.tools/mcp](https://musictool.tools/mcp). API access requires a qualifying paid account.

## Remote MCP

Use Streamable HTTP at `https://musictool.tools/api/mcp` and bind the Authorization Bearer token to `MUSICTOOL_API_KEY` in your client's environment. For Codex, add this entry to your local client configuration and set the environment variable before launching Codex.

```toml
[mcp_servers.musictool]
url = "https://musictool.tools/api/mcp"
bearer_token_env_var = "MUSICTOOL_API_KEY"
```

See the [setup page](https://musictool.tools/mcp) for other clients.

## CLI

Requires Node.js 22 or newer.

```sh
npm install -g @musictool/cli
musictool login --browser
musictool credits --json
musictool generate "Warm instrumental jazz" --instrumental --wait -o ./results
musictool song extend SONG_ID --continue-at 45 --wait
musictool cover ./source.wav "Acoustic arrangement" --wait
musictool lyrics "A city at dawn" --language en --wait
musictool stems ./source.wav -o ./stems
musictool vocal-cleanup ./source.wav -o ./cleaned.mp3
musictool songs --json
musictool job song JOB_ID --wait
musictool download SONG_ID -o ./song.mp3
```

Run without installation using `npx --package @musictool/cli musictool --help`. The CLI reads `MUSICTOOL_API_KEY` first and otherwise uses `~/.musictool/config.json` from `musictool login --browser` (local browser page) or `musictool login` (hidden terminal prompt).

Use `--json` for results on stdout and errors on stderr. Paid submissions return a job ID and request ID. Use `--wait` to poll, `-o` or `--out` to wait and download audio, and `job` to resume polling. Use a directory for stems or multiple song outputs. Use `--request-id UUID` with identical inputs to retry a submission. The job commands accept `song`, `lyrics`, `stems`, and `vocal-cleanup` as job kinds.

## Agent Skill

```sh
npx skills add musictool-tools/musictool-mcp
```

The [skill](skills/musictool/SKILL.md) guides local setup and credential entry. Keep your API key in your local environment or the hidden CLI login prompt.

## Tools and credits

| MCP tool                                                                  |              Credits |
| ------------------------------------------------------------------------- | -------------------: |
| `generate_song`, `extend_song`, `cover_song`                              |               5 each |
| `generate_lyrics`                                                         |                    1 |
| `separate_stems`                                                          | 2 per started minute |
| `vocal_cleanup`                                                           | 2 per started minute |
| `get_credits`, `list_songs`, `get_song`, `download_song`                  |                 Free |
| `create_upload_url`, `register_asset`                                     |                 Free |
| `get_song_job`, `get_lyrics_job`, `get_stem_job`, `get_vocal_cleanup_job` |                 Free |

[MIT license](LICENSE).
