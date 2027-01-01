# Echo CLI manifest and local service

Other programs on the same computer can use the read-only actions of `echo` without starting a
command for each one. Four commands belong together:

| Command | What it does |
| --- | --- |
| `echo manifest` | Prints every CLI action as JSON, with its id, access (`read` or `write`) and risk. |
| `echo serve` | Starts a service on `127.0.0.1` that offers the read-only actions listed below. |
| `echo capabilities` | Prints one SDK row with strict input and output schemas for each served action. |
| `echo capabilities check` | Calls a running service and reports which of its actions work. |

`echo manifest` and `echo capabilities` need no API key, send no request and register nothing.
Every row of `echo capabilities` has the health `unknown`, because nothing has called the action yet;
[`echo capabilities check`](#check-the-service) does that.

## Start the service

Set a token of at least 16 characters in `ECHO_SERVICE_TOKEN`, then start the service:

```bash
export ECHO_SERVICE_TOKEN='example-token-not-real'
echo serve
```

`echo` is also a built-in command of most shells. Where the shell answers instead of the CLI, start
the program by its path, such as `node dist/index.js serve` in a built copy of this repository.

When the service is ready it prints one line on standard output:

```json
{"event":"listening","url":"http://127.0.0.1:47320"}
```

- `--port <n>` (default 47320). With `0` the system picks a free port; read it from the line above.
- `--time-limit <ms>` (default 20000) is the time limit for one request, at most 30000.

- `--token-file <path>` reads the token from a file instead of `ECHO_SERVICE_TOKEN`. Spaces and line
  breaks around the token are dropped.

The service listens on `127.0.0.1` only and writes no log. The API key and the gateway come from the
usual [configuration](../README.md#configuration); callers never send them.

### Run it as a system service

Keep the token in a file that only the service's user can read, and pass the file with
`--token-file`, so the token is not in the environment of the process. To see whether the service is
up, ask `GET /v1/health`.

On `SIGTERM` or `SIGINT` the service takes no new calls, finishes the running ones within the time
limit and exits with code 0.

## Routes

Every request except `GET /v1/health` needs the header `Authorization: Bearer <service token>`.

| Request | Answer |
| --- | --- |
| `GET /v1/health` | The version and the number of actions. It does not ask the gateway. |
| `GET /v1/actions` | The offered actions with their fields. |
| `POST /v1/actions/<id>` | Runs one action. The body is a JSON object with its fields, at most 65536 bytes. |

An action without required fields also accepts an empty body. A field that is not listed below is
refused.

```bash
curl -X POST http://127.0.0.1:47320/v1/actions/echo.cli.engine.search \
  -H 'Authorization: Bearer example-token-not-real' \
  -H 'Content-Type: application/json' \
  -d '{"query": "depreciation", "limit": 3}'
```

A success has the HTTP status 200. `data` holds what the action returned:

```json
{"ok": true, "action": "echo.cli.engine.search", "data": {}}
```

## Errors

An error answer looks like this. `field` names the wrong field, and `upstreamStatus` is the HTTP
status of the gateway, or 0 when there was none. Each is there only when it applies.

```json
{"ok": false, "error": {"code": "missing_input", "message": "A required field is absent", "field": "query"}}
```

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `invalid_input` | 400 | The body is not a JSON object, or a field is unknown or has a wrong value. |
| `missing_input` | 400 | A required field is absent. |
| `unauthorized` | 401 | The service token is absent or wrong. |
| `not_found` | 404 | There is nothing at this path. |
| `unknown_action` | 404 | The service does not offer this action. |
| `method_not_allowed` | 405 | The path exists, but not for this HTTP method. |
| `body_too_large` | 413 | The body is over 65536 bytes. |
| `upstream_error` | 502 | The gateway refused the call or could not be reached. |
| `not_configured` | 503 | The action needs an API key and none is configured. |
| `time_limit` | 504 | The call did not finish within the time limit. |

## Check the service

`echo capabilities check` sends one real call to every served action and compares the answer with the
output schema of its row. It also proves that the service refuses a call without a token, with a wrong
token, for an unknown action, with a missing field and with an unknown field.

```bash
export ECHO_SERVICE_TOKEN='example-token-not-real'
echo capabilities check --examples examples.json
```

- `--base-url <url>` is the address of the service (default `http://127.0.0.1:47320`).
- `--examples <file>` is a JSON file with one input object for each action that needs input:

```json
{
  "echo.cli.engine.search": {"query": "depreciation", "limit": 3},
  "echo.cli.brain.recall": {"key": "example"}
}
```

The report is one JSON object with `ok`, `counts`, `actions` and `refusals`. It never holds the token
or the data of an answer. Each entry has a `result`: `passed`, `failed` or `not_tried`. The last two
come with a `reason`:

| Reason | Meaning |
| --- | --- |
| `no_example` | The action needs input and the examples file has none for it. |
| `no_answer` | No complete answer came within the time limit. |
| `wrong_status` | The HTTP status, given in `status`, is not the expected one. |
| `wrong_answer` | The answer does not match the output schema or the expected error. |

The exit code is 0 only when every action and every refusal passed. The service therefore needs an API
key and a working gateway: without a key most actions fail with the status 503.

## Actions

Commands that change something are not offered. A field without a note accepts any text that is not
blank.

| Action | Same as | Fields |
| --- | --- | --- |
| `echo.cli.config.get` | `echo config get` | `key` (one of `apiKey`, `gatewayUrl`, `defaultDomain`, `defaultPersonality`, `outputFormat`, `verbose`) |
| `echo.cli.config.path` | `echo config path` | none |
| `echo.cli.status` | `echo status` | none |
| `echo.cli.engine.list` | `echo engine list` | none |
| `echo.cli.engine.search` | `echo engine search` | `query` (required)<br>`limit` (whole number, 1 to 1000) |
| `echo.cli.engine.info` | `echo engine info` | `engineId` (required) |
| `echo.cli.engine.status` | `echo engine status` | none |
| `echo.cli.knowledge.search` | `echo knowledge search` | `query` (required)<br>`limit` (whole number, 1 to 1000) |
| `echo.cli.knowledge.categories` | `echo knowledge categories` | none |
| `echo.cli.brain.search` | `echo brain search` | `query` (required)<br>`limit` (whole number, 1 to 1000) |
| `echo.cli.brain.recall` | `echo brain recall` | `key` (required) |
| `echo.cli.brain.stats` | `echo brain stats` | none |
| `echo.cli.doctrine.list` | `echo doctrine list` | `domain` |
| `echo.cli.doctrine.providers` | `echo doctrine providers` | none |
| `echo.cli.search` | `echo search` | `query` (required)<br>`sources` (list of `engines`, `knowledge`, `brain`)<br>`limit` (whole number, 1 to 1000) |
| `echo.cli.tools.search` | `echo tools search` | `query` (required)<br>`category`<br>`limit` (whole number, 1 to 1000) |
| `echo.cli.tools.list` | `echo tools list` | `category` |
| `echo.cli.tools.chains` | `echo tools chains` | none |
| `echo.cli.tools.recommend` | `echo tools recommend` | `task` (required) |
| `echo.cli.tools.stats` | `echo tools stats` | none |
| `echo.cli.bots.templates` | `echo bots templates` | none |
| `echo.cli.bots.list` | `echo bots list` | none |
| `echo.cli.bots.logs` | `echo bots logs` | `deploymentId` (required) |
| `echo.cli.scrapers.templates` | `echo scrapers templates` | none |
| `echo.cli.scrapers.jobs` | `echo scrapers jobs` | `status` (one of `pending`, `running`, `completed`, `failed`) |
| `echo.cli.scrapers.results` | `echo scrapers results` | `jobId` (required) |
| `echo.cli.dashboard.usage` | `echo dashboard usage` | `period` (one of `today`, `week`, `month`) |
| `echo.cli.dashboard.tenants` | `echo dashboard tenants` | none |
| `echo.cli.dashboard.audit` | `echo dashboard audit` | `limit` (whole number, 1 to 1000) |
| `echo.cli.worker.list` | `echo worker list` | none |
| `echo.cli.forge.status` | `echo forge status` | `buildId` (required) |
| `echo.cli.forge.list` | `echo forge list` | none |
| `echo.cli.agi.status` | `echo agi status` | none |
| `echo.cli.agi.history` | `echo agi history` | `limit` (whole number, 1 to 1000) |
| `echo.cli.compose.list` | `echo compose list` | none |
| `echo.cli.compose.info` | `echo compose info` | `compoundId` (required) |
| `echo.cli.webhooks.list` | `echo webhooks list` | none |
| `echo.cli.plans` | `echo plans` | none |
| `echo.cli.usage` | `echo usage` | none |
| `echo.cli.whoami` | `echo whoami` | none |
| `echo.cli.manifest` | `echo manifest` | none |
