(() => {
  const STORAGE_KEY = "markvault-site:lang";

  const BRAZIL_TIMEZONES = new Set([
    "America/Sao_Paulo",
    "America/Fortaleza",
    "America/Recife",
    "America/Bahia",
    "America/Belem",
    "America/Manaus",
    "America/Cuiaba",
    "America/Campo_Grande",
    "America/Porto_Velho",
    "America/Boa_Vista",
    "America/Rio_Branco",
    "America/Maceio",
    "America/Araguaina",
    "America/Santarem",
    "America/Noronha",
    "America/Eirunepe",
    "Brazil/East",
    "Brazil/West",
    "Brazil/Acre",
    "Brazil/DeNoronha",
  ]);

  const PT_STRINGS = {
    "meta.title": "MarkVault — Notas em Markdown, AI Memory e Terminal Integrado com Git Sync",

    "nav.features": "Recursos",
    "nav.terminal": "Terminal",
    "nav.server": "Self-Hosted",
    "nav.mcp": "MCP (IA)",
    "nav.screenshots": "Capturas",
    "nav.security": "Segurança",
    "nav.download": "Baixar",

    "hero.latest": 'Última Versão <strong data-release-version>v0.5.2</strong>',
    "hero.badge.extra": "Notas, Terminal Integrado, AI Memory & Self-Hosted",
    "hero.title":
      'Notas em Markdown local-first,<br />sincronizadas com <span class="text-gradient">Git sob seu controle.</span>',
    "hero.subtitle":
      'Mantenha suas notas em arquivos <code>.md</code> puros com <strong>múltiplos vaults</strong> e chaves SSH dedicadas, rode agentes de IA e shells no <strong>terminal integrado multi-tab com splits e transparência real</strong>, conecte memória de IA via <strong>MCP</strong> ou hospede com <code>markvault-server</code> / Docker.',
    "hero.github": "Ver Código no GitHub",
    "hero.meta":
      "Gratuito para uso pessoal e não comercial · Feito com Tauri v2, Rust & CodeMirror 6 · Zero telemetria",

    "cta.default": "Baixar MarkVault",
    "cta.mac": "Baixar para macOS (.dmg)",
    "cta.win": "Baixar para Windows (.exe)",
    "cta.linux": "Baixar para Linux",

    "shot.tab.editor": "Live Preview & Backlinks",
    "shot.tab.terminal": "Terminal Integrado & Split",
    "shot.tab.git": "Git Sync Nativo",
    "shot.tab.secrets": "Notas Criptografadas",
    "shot.tab.backup": "Backup & Restauração",
    "shot.expand": "Ampliar",
    "shot.label.editor": "Live Preview, Wikilinks & Backlinks",
    "shot.label.terminal": "Terminal Integrado Multi-Tab, Splits & Agentes de IA",
    "shot.label.git": "Git Sync Nativo & Sincronização Agendada",
    "shot.label.secrets": "Notas Ocultas Criptografadas (AES-256-GCM)",
    "shot.label.backup": "Backup & Restauração Criptografados (.mvbackup / .zip)",

    "metric.binary": "Binário nativo em Rust + Tauri",
    "metric.local.val": "100% Local",
    "metric.local": "Arquivos Markdown puros no disco",
    "metric.crypto": "Cofre e backups com Argon2id",
    "metric.cloud.val": "Zero Nuvem",
    "metric.cloud": "Sua chave SSH, seu repo Git privado",

    "features.eyebrow": "Feito para Velocidade & Autonomia",
    "features.title":
      "Tudo o que você precisa em um workspace Markdown — sem o que atrapalha.",
    "features.subtitle":
      "Criado para engenheiros, escritores e pesquisadores que querem um app desktop leve e rápido, sem entregar suas notas para plugins pagos ou nuvens proprietárias.",

    "feat.live.title": "Live Preview & Split View",
    "feat.live.body":
      'Movido a CodeMirror 6. Títulos, código, checkboxes, tags e wikilinks renderizam inline enquanto você digita. Alterne entre Live, Leitura e Código com <code>Ctrl/Cmd+E</code> ou abra duas notas lado a lado no <strong>Split View</strong> (<code>Ctrl/Cmd+\\</code>).',

    "feat.git.title": "Múltiplos Vaults, Chaves SSH Dedicadas & Git Sync",
    "feat.git.body":
      'Alterne entre vaults Pessoal, Trabalho e Clientes (<code>Ctrl/Cmd+Shift+V</code>) — cada um com sua própria chave SSH (<code>IdentitiesOnly=yes</code>), descoberta automática em <code>~/.ssh</code>, teste de conexão SSH, clone Git direto e auto-sync agendado (<strong>5m, 15m, 30m, 1h</strong>).',

    "feat.history.title": "Histórico Visual & Diff de Notas",
    "feat.history.body":
      'Inspecione cada revisão Git da nota ativa (<code>Ctrl/Cmd+Shift+G</code>). Navegue por diffs coloridos ou snapshots completos e restaure qualquer versão anterior com um clique.',

    "feat.secrets.title": "Notas Ocultas Criptografadas",
    "feat.secrets.body":
      'Guarde códigos de recuperação, chaves de API e notas privadas em um cofre <strong>AES-256-GCM + Argon2id</strong> (<code>.vault-secrets/vault.mvsec</code>). Oculto da árvore e da busca, descriptografado só em RAM e sincronizado com segurança via Git.',

    "feat.links.title": "Wikilinks, Backlinks & #Tags",
    "feat.links.body":
      'Conecte ideias com autocompletar de <code>[[Nota]]</code> e barra retrátil de <strong>Backlinks</strong>. Organize assuntos com <code>#tags</code> inline e vá direto para qualquer ocorrência pelo explorador dedicado de <strong>Tags</strong>.',

    "feat.templates.title": "Templates & Notas Fixadas",
    "feat.templates.body":
      'Comece rápido com templates prontos de Daily, Reunião, Spec e ADR (<code>Ctrl/Cmd+Shift+N</code>) ou crie os seus em <code>Templates/*.md</code> com variáveis <code>{{date}}</code> e <code>{{title}}</code>. Fixe suas notas mais usadas no topo da barra lateral.',

    "feat.backup.title": "Backup & Restauração Criptografados",
    "feat.backup.body":
      'Exporte seu vault inteiro em 1 clique para <code>.zip</code> ou para um arquivo <strong><code>.mvbackup</code> criptografado com AES-256</strong>. Restaure em uma pasta nova ou sobreponha um vault existente com proteção contra Zip-Slip.',

    "feat.lock.title": "Bloqueio do App & Privacidade",
    "feat.lock.body":
      'Proteja o acesso ao MarkVault ao abrir e após inatividade com senha hasheada via Argon2id (<code>Ctrl/Cmd+L</code>). Zero contas, zero analytics e zero tráfego de rede além do seu próprio repositório Git.',

    "feat.search.title": "Busca Instantânea & Quick Switcher",
    "feat.search.body":
      'Pule para qualquer nota ou crie uma na hora com o Quick Switcher (<code>Ctrl/Cmd+O</code>) e faça busca full-text nativa em Rust por todo o vault com <code>Ctrl/Cmd+Shift+F</code>.',

    "term.eyebrow":
      'Terminal Integrado · Novidade na <span data-release-version>v0.5.0</span>',
    "term.title":
      "Notas, AI Memory e um terminal multi-tab com splits — tudo no mesmo app.",
    "term.subtitle":
      'Rode <strong>Claude Code</strong>, <strong>Codex CLI</strong> ou seu shell do dia a dia direto no MarkVault Desktop sem sair das suas notas. Alterne para o Terminal em tela cheia com <code>Cmd/Ctrl+`</code> ou abra o modo <strong>Split (Notes + Terminal)</strong> para ver suas notas de AI Memory atualizarem ao vivo.',
    "term.point1":
      '<strong>Tabs no Topo &amp; Splits Redimensionáveis com o Mouse:</strong> abra várias abas com presets em 1 clique (Shell no Vault, Home, Claude Code, Codex), divida qualquer aba na vertical (<code>Cmd+D</code>) ou horizontal (<code>Cmd+Shift+D</code>) e ajuste os tamanhos arrastando o divisor — sem interromper nenhum processo.',
    "term.point2":
      '<strong>Botão Direito → Criar Nota &amp; Abertura no Terminal:</strong> selecione qualquer trecho no terminal, clique com o botão direito para criar uma nota direto na pasta escolhida (ou em 1 clique na pasta padrão), e defina <strong>Terminal</strong> ou <strong>Split</strong> como tela inicial nas configurações.',
    "term.point3":
      '<strong>Transparência Real, Seletor Visual de Fontes &amp; UI Limpa:</strong> slider de opacidade ao vivo (<code>35%–100%</code>) com blur nativo (Vibrancy no macOS / Acrylic no Windows), seletor com busca e preview real das fontes instaladas, barra superior unificada e Activity Rail minimalista.',
    "term.diagram.header": "Terminal Workspace · Tabs, Splits, Transparência & Fontes",
    "term.diagram.c1": "# Ajustes ao vivo direto no topo do terminal:",
    "term.diagram.f1": "PTY nativo em Rust (portable-pty)",
    "term.diagram.f2": "Exclusivo Desktop · Sem risco de shell web",

    "srv.eyebrow":
      'Servidor Web Self-Hosted &amp; Docker · <code>markvault-server</code>',
    "srv.title":
      "Hospede o MarkVault onde quiser — binário headless de ~5 MB, sem dependências gráficas.",
    "srv.subtitle":
      'Rode o <code>markvault-server</code> em VPS, homelab, Raspberry Pi (<code>x86_64</code> / <code>arm64</code>) ou Docker sem GTK, WebKit ou X11. Acesse seu workspace completo de qualquer navegador (desktop ou celular) junto com um endpoint <code>/mcp</code> centralizado.',
    "srv.point1":
      '<strong>100% de Paridade no Navegador:</strong> Live Preview, Split View, Múltiplos Vaults com chaves SSH isoladas, Git Sync, Histórico Visual &amp; Diff, Notas Ocultas Criptografadas, download/upload de <code>.mvbackup</code>/<code>.zip</code> e atualizações ao vivo via <strong>SSE</strong> quando o MCP escreve.',
    "srv.point2":
      '<strong>Autenticação Remota Segura:</strong> exige login com <strong>Argon2id</strong> e cookies de sessão <code>HttpOnly; SameSite=Strict</code> sempre que exposto além de <code>127.0.0.1</code> — pronto para Tailscale, Caddy, Nginx ou Cloudflare Tunnel.',
    "srv.point3":
      '<strong>Instalação em 1 Comando &amp; Docker Multi-Arch:</strong> instale via <code>install.sh --server</code> no Linux <code>x86_64</code> / <code>arm64</code> ou use o <code>Dockerfile</code> multi-stage com Git e OpenSSH pré-instalados.',
    "srv.diagram.header": "markvault-server · Linux x86_64 / arm64 & Docker",
    "srv.diagram.c1": "# Instale o binário headless com Web UI embutida (~5 MB)",
    "srv.diagram.c2": "# Rode com múltiplos vaults, login Argon2id e /mcp centralizado",
    "srv.diagram.f1": "Zero GTK/WebKit/X11",
    "srv.diagram.f2": "Argon2id + pronto para Docker",

    "mcp.eyebrow": "Servidor MCP Nativo · Desktop &amp; Self-Hosted",
    "mcp.title":
      "Transforme seu vault na memória persistente das suas IAs — com Setup em 1 Clique.",
    "mcp.subtitle":
      'O MarkVault traz um servidor <strong>Model Context Protocol (MCP)</strong> nativo em Rust. Clique uma vez em <strong>Settings → MCP (AI)</strong> (ou rode <code>markvault --setup-mcp all</code>) para configurar <strong>Antigravity</strong>, <strong>Claude Code</strong>, <strong>Cursor</strong> ou <strong>Claude Desktop</strong> com regras globais automáticas — assim todo chat novo lembra dos seus projetos sem você colar prompts.',
    "mcp.point1":
      '<strong>Setup em 1 Clique &amp; Regras Globais de Memória:</strong> adiciona o <code>markvault</code> de forma segura na configuração MCP de cada agente (com backup <code>.markvault.bak</code> e remoção em 1 clique) e instala a regra de memória em <code>GEMINI.md</code>, <code>CLAUDE.md</code> ou <code>markvault-memory.mdc</code>.',
    "mcp.point2":
      '<strong>Somente Leitura por Padrão + Escrita Opcional (Sem Delete):</strong> 7 tools de leitura e resources <code>markvault://note/{path}</code> prontos para uso, além de <code>create_note</code>, <code>append_to_note</code>, <code>update_note</code> e <code>create_folder</code> opcionais limitados a pastas permitidas (ex.: <code>AI-Memory</code>) com atualização ao vivo na UI.',
    "mcp.point3":
      '<strong>HTTP Streamable Local &amp; Stdio Headless:</strong> roda em <code>127.0.0.1:27124/mcp</code> (Bearer auth + proteção contra DNS rebinding) ou via <code>markvault --mcp</code> mesmo com o app fechado. Exclusões, <code>.vault-secrets/vault.mvsec</code>, dotfiles e symlinks externos são sempre bloqueados.',
    "mcp.diagram.header": "Setup em 1 Clique · Settings → MCP (AI) ou CLI",
    "mcp.diagram.c1": "# Configura todos os agentes de IA detectados em um comando",
    "mcp.diagram.c2": "// Ou conecte via HTTP Streamable local",
    "mcp.diagram.http": "(Bearer auth · Sync ao vivo na UI)",
    "mcp.diagram.f1": "Setup e remoção em 1 clique",
    "mcp.diagram.f2": "Sem delete · Segredos bloqueados",

    "sec.eyebrow": "Privacidade desde o Design",
    "sec.title":
      "Markdown puro quando você quer portabilidade. Criptografia forte quando precisa de sigilo.",
    "sec.subtitle":
      "O MarkVault não força você a escolher entre notas legíveis e privacidade forte. Sua base de conhecimento fica em Markdown padrão com histórico Git completo, enquanto informações sensíveis vivem em um cofre criptografado autenticado que sincroniza entre dispositivos como ciphertext opaco.",
    "sec.point1":
      '<strong>Zero contas, zero telemetria:</strong> o MarkVault não faz requisições externas além de chamar o seu <code>git</code> remote local.',
    "sec.point2":
      "<strong>Criptografia moderna em Rust puro:</strong> derivação de chave Argon2id + criptografia autenticada AES-256-GCM com salt e nonce aleatórios a cada salvamento.",
    "sec.point3":
      "<strong>Higiene de memória:</strong> notas ocultas são descriptografadas apenas em RAM e apagadas imediatamente ao bloquear ou fechar.",
    "sec.diagram.header": "~/MeuVault (sincronizado com repo privado no GitHub)",
    "sec.diagram.n1": "# Markdown puro + [[wikilinks]]",
    "sec.diagram.n2": "# Histórico completo de diff & merge no Git",
    "sec.diagram.n3": "# Templates reutilizáveis",
    "sec.diagram.n4": "Oculto da árvore e da busca",
    "sec.diagram.sync": "⇄ Git SSH Privado ⇄",
    "sec.diagram.end": "Sempre sincronizado, sempre seu",

    "keys.eyebrow": "Foco no Teclado",
    "keys.title": "Feito para não entrar no seu caminho.",
    "keys.k12": "Alternar Terminal Integrado (Shift+` para Split)",
    "keys.k13": "Dividir pane do terminal na vertical / horizontal",
    "keys.k14": "Abrir nova aba no terminal",
    "keys.k1": "Quick Switcher (buscar ou criar nota)",
    "keys.k11": "Trocar Vaults e perfis de chave SSH",
    "keys.k2": "Criar nota a partir de template",
    "keys.k3": "Busca full-text em todo o vault",
    "keys.k4": "Alternar Live Preview / Leitura / Código",
    "keys.k5": "Abrir/fechar Split View lado a lado",
    "keys.k6": "Histórico Git visual e Diff da nota",
    "keys.k7": "Sincronizar vault com Git agora",
    "keys.k8": "Abrir Notas Ocultas Criptografadas",
    "keys.k9": "Bloquear MarkVault imediatamente",
    "keys.k10": "Inserir ou envolver [[wikilink]]",

    "dl.eyebrow": "Download",
    "dl.title": 'Baixe o MarkVault <span data-release-version>v0.5.2</span>',
    "dl.subtitle":
      "Instale com um único comando no terminal ou baixe o instalador nativo compilado automaticamente via GitHub Actions. Sempre gratuito para uso pessoal e não comercial.",
    "dl.quick.unix": "Instalação Rápida — macOS & Linux",
    "dl.quick.unix.hint":
      'Instala o app + cria o comando <code>markvault</code> no terminal para MCP',
    "dl.quick.win": "Instalação Rápida — Windows (PowerShell)",
    "dl.quick.win.hint":
      'Baixa e executa o instalador <code>.exe</code> mais recente',
    "dl.mac.sub": "Binário Universal (Apple Silicon & Intel)",
    "dl.mac.btn": "Baixar .dmg Universal",
    "dl.mac.note": "Primeira abertura (build sem assinatura Apple)",
    "dl.linux.sub": "Fedora, Ubuntu, Debian, AppImage & Servidor Headless",
    "dl.linux.note": "Instalação rápida do servidor headless (x86_64 & arm64)",
    "dl.win.exe": "Instalador Windows (.exe)",
    "dl.win.msi": "Pacote MSI (.msi)",
    "dl.win.note": "Notas para Windows",
    "dl.win.hint":
      'No aviso do SmartScreen, clique em <strong>Mais informações → Executar mesmo assim</strong>. Instale o <a href="https://git-scm.com/download/win" target="_blank" rel="noopener noreferrer">Git for Windows</a> para usar Git sync.',
    "dl.all": "Ver todas as releases e changelogs no GitHub →",

    "btn.copy": "Copiar",
    "btn.copied": "Copiado!",

    "footer.license":
      'Licenciado sob <a href="https://github.com/nopp/markvault/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">PolyForm Noncommercial 1.0.0</a> — Gratuito para uso pessoal e não comercial com atribuição.',
    "footer.repo": "Repositório",
    "footer.releases": "Releases",
  };

  function isBrazilVisitor() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && BRAZIL_TIMEZONES.has(tz)) return true;
    } catch {
      // ignore Intl errors
    }

    const langs =
      Array.isArray(navigator.languages) && navigator.languages.length > 0
        ? navigator.languages
        : [navigator.language || ""];
    return langs.some((l) => {
      const lower = String(l).toLowerCase().replace("_", "-");
      return lower === "pt-br" || lower.startsWith("pt-br-") || lower === "pt";
    });
  }

  function detectInitialLang() {
    const param = new URLSearchParams(window.location.search).get("lang");
    if (param) {
      const norm = param.toLowerCase();
      if (norm.startsWith("pt")) return "pt";
      if (norm.startsWith("en")) return "en";
    }
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "pt" || saved === "en") return saved;
    } catch {
      // ignore storage errors
    }
    return isBrazilVisitor() ? "pt" : "en";
  }

  // Capture default English content from the DOM once so switching EN <-> PT is lossless.
  const enTextCache = new Map();
  const enHtmlCache = new Map();
  const defaultTitle = document.title;

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    enTextCache.set(el.getAttribute("data-i18n"), el.textContent);
  });
  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    enHtmlCache.set(el.getAttribute("data-i18n-html"), el.innerHTML);
  });

  let currentLang = detectInitialLang();
  const listeners = new Set();

  function t(key, fallback) {
    if (currentLang === "pt" && key in PT_STRINGS) {
      return PT_STRINGS[key];
    }
    if (enTextCache.has(key)) return enTextCache.get(key);
    return fallback !== undefined ? fallback : key;
  }

  function applyLanguage(lang, persist = false) {
    currentLang = lang === "pt" ? "pt" : "en";
    document.documentElement.lang = currentLang === "pt" ? "pt-BR" : "en";
    document.title = currentLang === "pt" ? PT_STRINGS["meta.title"] : defaultTitle;

    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, currentLang);
      } catch {
        // ignore
      }
    }

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (currentLang === "pt" && key in PT_STRINGS) {
        el.textContent = PT_STRINGS[key];
      } else if (enTextCache.has(key)) {
        el.textContent = enTextCache.get(key);
      }
    });

    document.querySelectorAll("[data-i18n-html]").forEach((el) => {
      const key = el.getAttribute("data-i18n-html");
      if (currentLang === "pt" && key in PT_STRINGS) {
        el.innerHTML = PT_STRINGS[key];
      } else if (enHtmlCache.has(key)) {
        el.innerHTML = enHtmlCache.get(key);
      }
    });

    document.querySelectorAll("[data-set-lang]").forEach((btn) => {
      const active = btn.getAttribute("data-set-lang") === currentLang;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    listeners.forEach((fn) => fn(currentLang));
  }

  document.querySelectorAll("[data-set-lang]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyLanguage(btn.getAttribute("data-set-lang"), true);
    });
  });

  window.MarkVaultI18n = {
    getLang: () => currentLang,
    setLang: (lang) => applyLanguage(lang, true),
    t,
    onChange: (fn) => listeners.add(fn),
  };

  applyLanguage(currentLang, false);
})();
