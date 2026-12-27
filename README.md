# FlowType Notebook

FlowType Notebook is a coding companion for JupyterLab. It suggests code and Markdown while you type, shows proposed edits as a diff you can review, and explains notebook cells with links back to their source. It also works in standalone Python, shell (`.sh`), Markdown, and text files.

![FlowType reviewing a change to calculate the mean sale in a JupyterLab notebook](docs/images/notebook-review.png)

*Ask proposes a change to a cell. You can inspect the added line before applying it. This capture uses sample sales data and a simulated provider.*

## Install

Use **Python 3.10 or later** and **JupyterLab 4.4–4.x**. Run the install command in the Python environment that starts JupyterLab, even if your notebook kernel uses another environment.

For the PyPI release:

```sh
python -m pip install flowtype-notebook
```

Restart JupyterLab and reload its browser tab. The wheel includes the built frontend. To confirm installation, run `jupyter labextension list` and look for `flowtype-notebook` marked **enabled** and **OK**.

## Make your first suggestion

1. Open the command palette and choose **FlowType Notebook: Settings and usage**. Add a connection, select a provider, enter its API key if required, and choose a model your account can access. Test and save the connection.
2. Open a Python notebook. Type `sales = [120, 85, 95]`, start another line, and type `mean_sale =`. Pause for half a second. The suggested continuation appears in gray.
3. Press **Alt+Enter** (**Option+Return** on Mac) or tap **Accept** to insert the suggestion. **Esc** dismisses it. **Tab** remains available for JupyterLab’s native completion menu.

Provider presets include Telkomsel OCTA, OpenCode Go, OpenRouter, OpenAI, DeepSeek, Groq, Together AI, and xAI. Choose **OpenAI Compatible** to enter a custom base URL and model. Requests come from your browser, so the endpoint must allow your JupyterLab origin.

## Ask for a change or an explanation

| Task | How it works |
| --- | --- |
| Edit a notebook | Select text or one or more cells. Open **Ask** from the cell toolbar, describe the change, and generate a proposal. Review the diff, then apply or discard it. |
| Understand a result | Choose **Explain**. It is read-only and shows a short summary for each selected cell in a vertical carousel (clickable dots on phones, arrows on desktop). Type a follow-up in the same sheet, or follow a cell citation to inspect the source and its summary, then use **Back to explanation** to return. Include cell outputs when they matter, such as an exception traceback. |
| Extract a helper | Select Python cells and ask “Move this function into helpers.py and update requirements.txt.” Review the module, dependency additions, and notebook imports together before applying. |
| Revisit an edit | Open **FlowType Notebook: Session edit history** to inspect applied notebook changes. **Undo last Ask** can revert a group while its cells and files still match. |

In a standalone `.py`, `.sh`, `.md`, `.markdown`, or `.txt` file, select text and choose **Ask about this file…** from the context menu. Ask and Explain target the complete selected lines. With only a cursor, the whole file is the target, subject to the context budget. Reviews open beneath the target and follow you when you scroll; multi-change file replacements split into hunks with collapsed unchanged gaps and a change strip. Use the editor’s normal Undo after applying a file edit.

In **Settings → Guidance**, save preferences for every Ask and Explain request, such as “Use pandas and explain assumptions briefly.” New settings start with **Data quality**, **Exploratory analysis**, and **Incremental pipelines**. Choose **Add skill** and select a predefined skill to add a template or restore a removed skill, then click **Save**. The library also includes **Metrics and joins**, **Predictive modelling**, **Model evaluation**, and **Experiment analysis**. Each saved copy is editable. Notebook and file tasks default to **Auto**. Pi can load a relevant skill by name during an edit; single-request tasks match the prompt against saved skills locally. Open **Guidance · Auto**, uncheck **Auto**, then select one or more skills for this task. Choosing Auto again clears every manual check. Turning Auto off with no skills checked uses only your saved preferences. Use **Create with AI** or **Refine with AI** beside the skill or preferences field. Review the draft, choose **Use draft**, then **Save**. Drafting sends the field contents, skill name when applicable, and your instructions through the connection and model shown beside the AI action, using its current Completion settings.

## Privacy and usage

FlowType sends the prompt and relevant source to the active model connection. Notebook inline suggestions can use earlier cells. For Ask and Explain, you choose the context scope and whether to include outputs. Standalone file Ask uses a direct request.

API keys stay in browser-tab memory by default. **Remember key for 7 days** enables encrypted browser storage on HTTPS or localhost with sliding renewal after use. Private words are stored in the JupyterLab server-local encrypted file, not in browser storage. Review the privacy rules for email addresses, phone numbers, IP addresses, and credentials before working with sensitive data. **Usage** shows request counts and provider-reported tokens per connection. The activity chart shows request intensity across connections, with 14 UTC days as columns and four six-hour bands as rows. Older undated totals remain in lifetime usage. Cancelled requests can lack a final token count.

## Troubleshooting

- **No ghost text:** Check the active connection, the FlowType inline toggle, and JupyterLab’s **Settings → Settings Editor → Inline Completer**. Try a focused editor with at least ten characters and no active selection.
- **Tab opens another menu:** That is JupyterLab’s native completion list. Press **Esc** to close it, then **Alt+Enter** to accept a visible FlowType suggestion.
- **Connection test fails:** Check the model ID, key permissions, and browser access to the endpoint. A successful terminal request alone does not confirm browser access.
- **Reasoning model returns empty suggestions:** Try a lower inline reasoning setting or a different model. Inline reasoning can be configured independently of Ask.

[Development](DEVELOPMENT.md) · [Release guide](RELEASING.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
