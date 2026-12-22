# Guida al Deploy e Aggiornamento di Chattiamo

Questa guida descrive il flusso completo per sviluppare in locale, pubblicare l'immagine Docker su GitHub Container Registry (`ghcr.io`), deployare su Proxmox tramite **Portainer** ed esporre l'applicazione in HTTPS con **Caddy**.

---

## 1. Sviluppo Locale su Windows (senza Docker)

1. Copia il file di configurazione di esempio:
   ```powershell
   copy .env.example .env
   ```
2. Modifica `.env` impostando `NODE_ENV=development`, `TRUST_PROXY=false`, `DATA_DIR=../data`, `SESSION_SECRET` e `ADMIN_PASSWORD`.
3. Installa le dipendenze (solo la prima volta):
   ```powershell
   npm install
   npm --prefix server install
   npm --prefix client install
   ```
4. Avvia in modalità sviluppo (client su `http://localhost:5173`, server su `http://localhost:3000`):
   ```powershell
   npm run dev
   ```

---

## 2. Configurazione GitHub & Container Registry (`ghcr.io`)

### Token di accesso per il push dell'immagine
1. Su GitHub vai in **Settings → Developer settings → Personal access tokens → Tokens (classic)**.
2. Clicca **Generate new token (classic)**.
3. Spunta gli scope:
   - `write:packages` (include `read:packages`)
   - `repo` (necessario se il repository è privato)
4. Copia il token generato (`ghp_...`).

### Visibilità del Package su GitHub
Per permettere a Portainer di scaricare l'immagine senza autenticazione:
1. Vai su `https://github.com/erikartaz?tab=packages` e apri **chattiamo**.
2. Apri **Package settings → Danger Zone → Change visibility → Public**.

---

## 3. Build e Push dell'immagine Docker (da Ubuntu WSL2)

Dal terminale **Ubuntu (WSL2)**:

1. Effettua il login su `ghcr.io` (solo la prima volta o se cambia il token):
   ```bash
   echo "IL_TUO_TOKEN_GITHUB" | docker login ghcr.io -u erikartaz --password-stdin
   ```
2. Compila l'immagine (usando `--provenance=false` per compatibilità con il manifest di `ghcr.io`):
   ```bash
   docker build --provenance=false -t ghcr.io/erikartaz/chattiamo:latest /mnt/d/dev/Antigravity/chattiamo
   ```
3. Carica l'immagine sul registry:
   ```bash
   docker push ghcr.io/erikartaz/chattiamo:latest
   ```

---

## 4. Deploy su Proxmox con Portainer (da Repository GitHub)

1. Apri **Portainer** → **Stacks** → **+ Add stack**.
2. Imposta:
   - **Name:** `chattiamo`
   - **Build method:** `Repository`
   - **Repository URL:** `https://github.com/erikartaz/chattiamo`
   - **Repository reference:** `refs/heads/main`
   - **Compose path:** `docker-compose.yml`
3. Nella sezione **Environment variables**, aggiungi:
   - `SESSION_SECRET`: stringa lunga e casuale
   - `ADMIN_USERNAME`: `admin`
   - `ADMIN_PASSWORD`: password iniziale dell'amministratore
   - `ADMIN_DISPLAY_NAME`: `Amministratore`
   - `MAX_UPLOAD_MB`: `10` *(opzionale, default 10)*

   > **Attenzione:** evita il carattere `$` all'interno di `SESSION_SECRET` e `ADMIN_PASSWORD`, perché Docker Compose interpreta `$nome` come variabile da espandere.

4. Clicca **Deploy the stack**.

Tutti i dati (database SQLite `chattiamo.sqlite` e allegati `uploads/`) vengono salvati nel volume persistente `chattiamo_data` montato su `/app/data`.

---

## 5. Esposizione HTTPS con Caddy Reverse Proxy

Aggiungi uno dei seguenti blocchi al tuo **`Caddyfile`** su Proxmox:

- **Se Caddy gira su un altro container LXC o sull'host Proxmox:**
  ```caddyfile
  chat.tuodominio.it {
      reverse_proxy IP_HOST_DOCKER:3000
  }
  ```
- **Se Caddy gira in Docker sulla stessa rete di `chattiamo`:**
  ```caddyfile
  chat.tuodominio.it {
      reverse_proxy chattiamo:3000
  }
  ```

Ricarica Caddy (`systemctl reload caddy` oppure riavvia il container Caddy).  
Caddy gestirà automaticamente i certificati SSL (`https://`) e l'upgrade WebSocket (`wss://`).

---

## 6. Flusso per gli Aggiornamenti Futuri

Ogni volta che modifichi il codice:

1. **Testa e committa in locale (Windows):**
   ```powershell
   npm run build
   git add -A
   git commit -m "descrizione modifica"
   git push origin main
   ```
2. **Ricompila e pusha la nuova immagine (WSL2):**
   ```bash
   docker build --provenance=false -t ghcr.io/erikartaz/chattiamo:latest /mnt/d/dev/Antigravity/chattiamo
   docker push ghcr.io/erikartaz/chattiamo:latest
   ```
3. **Aggiorna su Portainer:**
   - Apri lo stack `chattiamo` → **Pull and redeploy** (oppure **Editor → Update the stack**).
   - Attiva l'opzione **Re-pull image and redeploy**.
   - I dati nel volume `chattiamo_data` restano invariati.

---

## 7. Backup dei Dati

Per fare un backup manuale del volume `chattiamo_data` dall'host Docker:
```bash
docker run --rm -v chattiamo_data:/data -v $(pwd):/backup alpine \
  tar czf /backup/chattiamo-backup-$(date +%F).tar.gz -C /data .
```
