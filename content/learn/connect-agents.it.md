## Accedi con un token locale

1. Apri `/settings/agents`. Assegna un nome al token e scegli i permessi. Per l'accesso locale lascia disattivato l'uso remoto.
2. Seleziona **Nuovo token**. Copia il valore prima di scegliere **Ho salvato il token**. Lo studio lo mostra una sola volta.
3. Dalla radice del progetto compila e installa la CLI locale. Imposta `MELLODIFAI_PAT` con il token nella shell da cui esegui l'accesso.
4. Passa il token alla CLI tramite lo standard input. Sostituisci l'indirizzo di esempio per Windows con quello del tuo studio. Elenca gli strumenti per verificare la connessione.

```bash label="Compila e installa la CLI"
pnpm install
pnpm --filter @mellodifai/cli build
npm install --global --install-links ./packages/cli
```

```bash label="Accedi allo studio locale"
node -e "process.stdout.write(process.env.MELLODIFAI_PAT || '')" | mellodifai login --url http://127.0.0.1:46300
mellodifai tools
```

## Registra il collegamento stdio

Scegli il comando per il tuo client. Il collegamento usa le credenziali salvate dalla CLI.

```bash label="Configura Claude Code"
claude mcp add mellodifai -- mellodifai mcp
```

```bash label="Configura Codex CLI"
codex mcp add mellodifai -- mellodifai mcp
```

```bash label="Configura Gemini CLI"
gemini mcp add -s user mellodifai mellodifai mcp
```

Per Cursor aggiungi la voce del server a `.cursor/mcp.json` nel progetto o alla configurazione utente.

```json label="Configura Cursor"
{
  "mcpServers": {
    "mellodifai": {
      "command": "mellodifai",
      "args": ["mcp"]
    }
  }
}
```

## Collegati tramite HTTP

Per l'accesso remoto abilita MCP remoto nello studio e crea un token remoto con scadenza. Indica al client l'endpoint `/api/mcp` dello studio. Se usi anche stdio, assegna alla connessione HTTP un nome distinto.

```json label="Configura due connessioni distinte in Gemini"
{
  "mcpServers": {
    "mellodifai": { "command": "mellodifai", "args": ["mcp"], "trust": false },
    "mellodifai-http": {
      "httpUrl": "http://127.0.0.1:46300/api/mcp",
      "headers": { "Authorization": "Bearer $MELLODIFAI_PAT" }
    }
  }
}
```

:::cards
- Approvazione | L'agente può chiedere la pubblicazione. Controlla la scheda di approvazione nello studio.
- Ripetizione di una scrittura | Quando ripeti una chiamata che accetta `idempotency_key`, riusa la chiave originale.
:::
