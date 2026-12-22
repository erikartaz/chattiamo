# Chattiamo — Documento di Progetto

> **Stato:** Bozza iniziale / Analisi dei Requisiti  
> **Target:** Web App di messaggistica privata self-hosted (uso familiare/minori + uso professionale/team)  
> **Ambiente di sviluppo:** Locale su Windows (senza Docker)  
> **Ambiente di produzione:** Container su Proxmox (LXC o OCI/Docker)

---

## 1. Visione e Obiettivi

**Chattiamo** è una web application di chat privata, moderna e self-hosted, progettata per un doppio utilizzo:
1. **Spazio sicuro per minori (10 anni):** utilizzata da tua figlia e dalle sue compagne di classe in un ambiente completamente chiuso, controllato e privo di rischi esterni.
2. **Spazio professionale per team:** utilizzata da te e dal tuo team di lavoro con un'estetica pulita, seria e produttiva, priva di elementi infantili.

Il principio guida è **"Sicurezza per design, estetica professionale, semplicità di gestione"**.

---

## 2. Requisiti Fondamentali (da te indicati)

- **Nessuna registrazione autonoma:** gli utenti non possono creare account da soli. L'unica fonte di creazione account è la **Consolle di Amministrazione**.
- **Design moderno, non infantile:** interfaccia elegante, contemporanea e piacevole, adatta sia a un contesto lavorativo che a ragazzine di 10 anni.
- **Tema Chiaro e Tema Scuro:** supporto completo a Light Mode e Dark Mode (con rilevamento automatico di sistema e selettore manuale).
- **Sviluppo locale senza Docker:** eseguibile direttamente su PC Windows con un semplice comando di avvio, senza dipendenze da container o servizi esterni pesanti in fase di sviluppo.
- **Pronta per Proxmox:** architettura pensata per essere pacchettizzata e deployata facilmente in un container su Proxmox (LXC Debian/Ubuntu o Docker) con configurazione tramite variabili d'ambiente e persistenza chiara dei dati.

---

## 3. Requisiti Speciali Suggeriti (a cui potresti non aver pensato)

### 3.1 Isolamento totale tra "Gruppo Bambine" e "Team Lavoro" (Workspaces)
Se la stessa applicazione ospita sia tua figlia/compagne sia il tuo team:
- **Segregazione dei dati (Workspaces / Spazi):** gli utenti appartenenti allo spazio *"Classe / Amiche"* **non devono poter vedere, cercare o contattare** gli utenti dello spazio *"Team Lavoro"* (e viceversa).
- **Profili di policy per Workspace:** ogni Workspace può avere regole proprie (es. filtro parole attivo per le bambine, disattivo per il team; condivisione PDF/codice attiva per il team, solo immagini per le bambine).

### 3.2 Sicurezza e Tutela dei Minori (senza complicare l'uso professionale)
- **Login tramite Username (senza obbligo di email):** bambine di 10 anni spesso non hanno un'email personale o non ricordano password complesse. L'admin crea l'account con `username` + password temporanea (o QR code / link di primo accesso) e può resettarla in 1 click.
- **Rimozione metadati EXIF dalle immagini:** ogni foto caricata nella chat viene ripulita automaticamente dai metadati (posizione GPS, modello telefono, data/ora esatta) prima di essere salvata su disco.
- **Filtro contenuti e parole vietate (Word Filter):** lista configurabile dall'admin (per singolo Workspace) che blocca o maschera linguaggio inappropriato.
- **Controllo link esterni e allegati:** nel Workspace protetto è possibile:
  - Disabilitare l'anteprima automatica di link esterni o mostrare un avviso prima di uscire dall'app (o bloccarli del tutto).
  - Limitare i tipi di file caricabili (es. solo immagini JPG/PNG/WebP, niente `.exe`, `.zip`, `.html`).
- **Orari di utilizzo ("Modalità Riposo / Scuola"):** possibilità per l'admin di impostare fasce orarie in cui un Workspace protetto diventa in sola lettura o offline (es. dalle 21:00 alle 07:30 o durante le ore scolastiche).
- **Pulsante "Segnala all'Admin":** su ogni messaggio, un'opzione semplice per segnalare qualcosa di sgradevole/inappropriato direttamente nella dashboard dell'amministratore.
- **Gestione Messaggi Diretti (DM):** possibilità per l'admin di decidere se abilitare i DM 1-a-1 in un Workspace o limitare la chat solo ai canali di gruppo supervisionati.
- **Timeout / Sospensione rapida:** l'admin può silenziare temporaneamente un utente (es. 1 ora / 24 ore) senza doverne eliminare l'account.

### 3.3 Funzionalità Chat Moderne ed Equilibrate
- **Tempo reale:** invio e ricezione istantanea via WebSocket, indicatore "sta scrivendo...", stato online/assente.
- **Interazioni essenziali:** risposta a un messaggio specifico (Reply/Quote), reazioni con emoji (👍 ❤️ 😂 🎉), modifica ed eliminazione dei propri messaggi.
- **Messaggi Vocali brevi:** molto apprezzati a 10 anni e comodi anche in ambito lavorativo (richiede HTTPS in produzione).
- **Sticker / Emoji Pack locali:** invece di integrare servizi esterni come Giphy/Tenor (che potrebbero mostrare contenuti non adatti ai 10 anni), includere un set curato di emoji e reazioni sicure direttamente nell'app.
- **Ricerca e Messaggi Fissati (Pinned):** utile per il team (link importanti, decisioni) e per le ragazze (regole del gruppo, avvisi).

### 3.4 Esperienza Mobile e Desktop (PWA)
- **Responsive Mobile-First:** a 10 anni useranno probabilmente tablet o smartphone; il team userà soprattutto desktop.
- **PWA (Progressive Web App):** installabile nella home screen di Android/iOS/Windows senza passare dagli app store, con supporto alle **Notifiche Push (Web Push)** per non perdere i messaggi.

### 3.5 Requisiti Tecnici per il Deploy su Proxmox
- **Reverse Proxy con Caddy (già attivo su Proxmox):** la web app verrà esposta tramite il **Caddy reverse proxy** già presente su Proxmox per gestire automaticamente i certificati SSL/TLS (`https://` e `wss://` per WebSockets, microfono e Web Push). L'app dovrà:
  - Supportare l'esecuzione dietro reverse proxy (`TRUST_PROXY` configurabile via `.env` per leggere correttamente `X-Forwarded-For` e `X-Forwarded-Proto` per cookie `Secure` e rate limiting).
  - Ascoltare su una porta locale configurabile (es. `PORT=3000`) in HTTP interno al container, delegando la terminazione TLS a Caddy.
  - Gestire correttamente l'upgrade WebSocket tramite proxy.
- **Database e Storage auto-contenuti:** usare **SQLite** (in modalità WAL) + cartella locale `uploads/` permette di:
  - Sviluppare su Windows con zero configurazione (nessun server Postgres/Redis da installare).
  - Fare backup banali su Proxmox (basta lo snapshot del container LXC o la copia di un singolo file `.db` e della cartella allegati).
- **Gestione limiti disco:** impostare nella consolle admin un limite massimo per singolo file e monitorare lo spazio occupato dagli allegati per evitare di riempire il disco del container Proxmox.
- **Healthcheck endpoint (`/api/health`):** utile per il monitoraggio del container.

---

## 4. Architettura Tecnica Proposta

Per massimizzare la velocità di sviluppo locale (senza Docker) e la leggerezza nel container Proxmox:

| Livello | Tecnologia Consigliata | Motivazione |
| :--- | :--- | :--- |
| **Frontend** | **React + TypeScript + Vite** | Veloce, modulare, ottimo supporto PWA |
| **Styling & UI** | **Tailwind CSS + Lucide Icons** | Design system moderno, tema Chiaro/Scuro nativo, zero look infantile |
| **Backend** | **Node.js (Fastify o Express) + TypeScript** | Unico linguaggio (TS) tra client e server, leggerissimo in LXC |
| **Real-time** | **WebSockets (`ws` o `socket.io`)** | Messaggi istantanei, stato online, typing indicator |
| **Database** | **SQLite (`better-sqlite3` o Prisma/Drizzle)** | Zero servizi esterni su Windows, altissime prestazioni, backup immediato |
| **Media Processing** | **Sharp** (opzionale/consigliato) | Ridimensionamento immagini e **rimozione metadati EXIF** |
| **Auth** | **Cookie HTTP-only + Sessioni/JWT + Argon2/bcrypt** | Sicurezza elevata contro XSS/CSRF |

### Struttura Progetto (Monorepo leggero)
```text
chattiamo/
├── client/          # Frontend React + Vite + Tailwind (Light/Dark theme)
├── server/          # Backend Node.js + API REST + WebSocket + SQLite
├── data/            # (Ignorata da git) database.sqlite + uploads/
├── .env.example     # Variabili di configurazione (porta, segreti, path dati)
├── PROGETTO.md      # Questo documento
└── package.json     # Script unificati (dev, build, start)
```

---

## 5. Consolle di Amministrazione (Requisiti)

Accessibile solo agli utenti con ruolo `SUPER_ADMIN`:
1. **Gestione Utenti:**
   - Crea utente (Username, Nome visualizzato, Password iniziale, Ruolo, Workspace assegnati).
   - Modifica / Sospendi (Timeout) / Disattiva utente.
   - Reset password in 1 click (genera nuova password temporanea con obbligo di cambio al login).
   - Revoca sessioni attive (forza il logout su tutti i dispositivi).
2. **Gestione Workspaces & Canali:**
   - Crea Workspace (es. *"Amiche"*, *"Team Tech"*).
   - Configura policy del Workspace: filtro parole, consenti DM, consenti link esterni, tipi file consentiti, fasce orarie di blocco.
   - Crea/gestisci canali e assegna membri.
3. **Moderazione & Sicurezza:**
   - Coda messaggi segnalati dagli utenti (con azioni: ignora, elimina messaggio, sospendi autore).
   - Gestione lista parole vietate.
   - Log attività amministrative (Audit Log).
4. **Sistema:**
   - Stato spazio disco usato da DB e allegati.
   - Impostazioni globali (dimensione max upload).

---

## 6. Roadmap di Sviluppo

- **Fase 1 — Fondamenta & Auth (MVP Core):**
  - Setup progetto (`client` + `server` + SQLite).
  - Sistema di autenticazione chiuso (solo login, cambio password obbligatorio al primo accesso).
  - Layout principale moderno con switch **Tema Chiaro / Scuro**.
  - Consolle Admin base: creazione utenti, creazione Workspace e Canali.
- **Fase 2 — Chat Real-Time:**
  - WebSocket per messaggi in tempo reale, canali e DM.
  - Reazioni emoji, risposte (reply), modifica/eliminazione messaggi, indicatore "sta scrivendo".
- **Fase 3 — Sicurezza Minori & Media:**
  - Upload immagini con rimozione metadati EXIF.
  - Filtro parole vietate, pulsante segnala, timeout utenti, fasce orarie per Workspace protetti.
  - Upload documenti (per Workspace standard/team).
- **Fase 4 — Rifinitura, PWA & Deploy Proxmox:**
  - Messaggi vocali e notifiche Web Push.
  - Configurazione PWA installabile.
  - Script/guida di deploy per Proxmox (Container LXC con Node.js + `systemd` + snippet `Caddyfile` per il reverse proxy esistente).

---

## 7. Decisioni Confermate

1. **Stack tecnologico:** TypeScript full-stack (`React + Vite + Tailwind CSS` per il frontend, `Node.js + Express/ws + SQLite` per il backend).
2. **Nome e Identità:** **Chattiamo**.
3. **Messaggi Diretti (DM):** **Abilitati** (all'interno del proprio Workspace, mantenendo l'isolamento tra Workspace diversi; restano comunque segnalabili e moderabili dall'Admin).
4. **Messaggi vocali:** **Inclusi** nel progetto (registrazione audio dal browser, riproduzione inline moderna).
