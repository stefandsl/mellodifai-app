## Prepara la bozza per YouTube

Apri **Pubblica** per un progetto con un video approvato. Nel pannello YouTube seleziona **Prepara la pubblicazione**.

1. Compila **Titolo** e **Testo della miniatura**. Nell'anteprima per telefono controlla che le due frasi funzionino insieme anche in piccolo.
2. Compila **Descrizione** e **Tag, separati da virgola**. Correggi gli errori segnalati prima di programmare l'uscita.
3. In **Copertina** scegli un fotogramma tra quelli disponibili oppure usa **Miniatura standard**. Seleziona **Salva bozza** per conservare le modifiche.

:::cards
- Titolo e miniatura | Dai al lettore un motivo per leggere entrambi. L'editor segnala le parole ripetute.
- Anteprima | Controlla come si leggono l'immagine e il titolo in piccolo prima di chiedere l'approvazione.
:::

## Programma e approva

Inserisci data e ora future in **Slot di pubblicazione (ora di Roma)**, poi seleziona **Programma**. Lo studio salva le modifiche e chiede l'approvazione per quell'orario.

- Controlla la scheda nel pannello del progetto o nelle impostazioni di pubblicazione. Scegli **Approva** per autorizzare il piano o **Rifiuta** per respingerlo.
- Il video approvato viene caricato come privato. Diventa pubblico all'orario programmato.

## Ferma o modifica l'uscita

Usa **Veto** prima della consegna al provider per fermare un'uscita programmata. Se il piano è fermo, leggi il motivo. Se la consegna non ha raggiunto YouTube, **Rimetti in bozza** riporta il piano in bozza per una nuova approvazione.

```bash label="Prepara il piano e controlla l'anteprima"
mellodifai publish-plan <version_id>
mellodifai publish-preview <schedule_id>
```

```bash label="Imposta l'orario e richiedi l'approvazione"
mellodifai publish-schedule <schedule_id> "<future-slot-in-ISO-8601-format>"
mellodifai publish-request <schedule_id>
```
