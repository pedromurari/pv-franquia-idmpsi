(() => {
  // Inscrição na masterclass: grava pela edge function `inscricao-evento` e,
  // confirmada, leva a pessoa direto pro grupo do WhatsApp -- sem página de
  // obrigado no meio, que é onde se perde gente entre o cadastro e o grupo.
  //
  // O link do grupo NÃO está nesta página: ele vem na resposta do servidor,
  // depois que a inscrição foi gravada. Assim ninguém entra no grupo sem
  // virar inscrito, e trocar de grupo (limite de 1024 membros) não exige
  // mexer aqui.
  const EVENTO = 'masterclass-alem-do-consultorio';
  const NOME_CONTEUDO = 'Masterclass Além do Consultório';
  const INICIO = new Date('2026-12-10T20:00:00-03:00');
  const endpoint = 'https://bremvrsjmnsvtpgcsgtj.supabase.co/functions/v1/inscricao-evento';

  const form = document.getElementById('masterclass-form');
  const cartao = document.getElementById('cartao-inscricao');
  const button = form.querySelector('.form-btn');
  const erro = document.getElementById('mc-erro');
  const consent = document.getElementById('mc-consentimento');
  let enviando = false;

  // --- Atribuição de campanha -------------------------------------------
  // Mesma chave e mesma regra da captura principal (captura.js): clique com
  // utm/fbclid/gclid substitui o que havia; visita direta depois nunca apaga
  // uma atribuição de anúncio. Compartilhar a chave é proposital -- quem
  // chegou por um anúncio da masterclass e depois pedir reunião no site
  // principal continua atribuído à campanha que trouxe a pessoa.
  const CHAVE_ATRIBUICAO = 'idmpsi_atribuicao';
  const CAMPOS_URL = {
    utm_source: 'utmSource', utm_medium: 'utmMedium', utm_campaign: 'utmCampaign',
    utm_content: 'utmContent', utm_term: 'utmTerm', fbclid: 'fbclid', gclid: 'gclid',
  };

  function capturarAtribuicao() {
    try {
      const params = new URLSearchParams(window.location.search);
      const novo = {};
      let temParametro = false;
      for (const [paramUrl, chave] of Object.entries(CAMPOS_URL)) {
        const valor = params.get(paramUrl);
        if (valor) { novo[chave] = valor.slice(0, 255); temParametro = true; }
      }
      let referrerHost = '';
      if (document.referrer) {
        try { referrerHost = new URL(document.referrer).hostname; } catch { /* referrer inválido */ }
      }
      const landingPath = window.location.pathname.slice(0, 255);
      if (temParametro) {
        localStorage.setItem(CHAVE_ATRIBUICAO, JSON.stringify({ ...novo, referrerHost, landingPath, capturadoEm: Date.now() }));
      } else if (!localStorage.getItem(CHAVE_ATRIBUICAO)) {
        localStorage.setItem(CHAVE_ATRIBUICAO, JSON.stringify({ referrerHost, landingPath, capturadoEm: Date.now() }));
      }
    } catch { /* localStorage indisponível -- segue sem atribuição */ }
  }

  function obterAtribuicao() {
    try { return JSON.parse(localStorage.getItem(CHAVE_ATRIBUICAO) || '{}'); } catch { return {}; }
  }

  capturarAtribuicao();

  // --- Rastreamento Meta (pixel + CAPI com o mesmo event_id) --------------
  function gerarEventId() {
    try { if (crypto?.randomUUID) return crypto.randomUUID(); } catch { /* navegador antigo */ }
    return 'reg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 11);
  }

  function lerCookie(nome) {
    const achado = document.cookie.split('; ').find((item) => item.startsWith(nome + '='));
    return achado ? decodeURIComponent(achado.slice(nome.length + 1)) : '';
  }

  // Remonta o `_fbc` quando o clique no anúncio veio antes do pixel gravar o
  // cookie. O índice de subdomínio é copiado do `_fbp` (ver captura.js).
  function obterFbc(atribuicao) {
    const cookie = lerCookie('_fbc');
    if (cookie) return cookie;
    if (!atribuicao.fbclid) return '';
    const partes = lerCookie('_fbp').split('.');
    const indice = partes.length >= 2 && /^\d+$/.test(partes[1]) ? partes[1] : '2';
    return 'fb.' + indice + '.' + (atribuicao.capturadoEm || Date.now()) + '.' + atribuicao.fbclid;
  }

  // --- Contagem regressiva (pelo calendário de Brasília) ------------------
  function dataBrasilia(data) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(data);
  }

  function atualizarContagem() {
    const alvo = document.getElementById('contagem');
    if (!alvo) return;
    const agora = new Date();
    if (agora >= INICIO) {
      alvo.textContent = agora - INICIO < 3 * 3600 * 1000 ? 'Acontecendo agora.' : '';
      return;
    }
    const dias = Math.round((Date.parse(dataBrasilia(INICIO)) - Date.parse(dataBrasilia(agora))) / 86400000);
    alvo.textContent = dias === 0 ? 'É hoje, às 20h.' : dias === 1 ? 'É amanhã, às 20h.' : 'Faltam ' + dias + ' dias.';
  }
  atualizarContagem();

  // --- Formulário ----------------------------------------------------------
  function atualizarBotao() { button.disabled = enviando || !consent.checked; }
  consent.addEventListener('change', atualizarBotao);

  function mostrarSucesso(grupoUrl, nova) {
    const seguro = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(grupoUrl || '');
    cartao.innerHTML =
      '<div class="sucesso" role="status">' +
        '<div class="sucesso-icone"><svg viewBox="0 0 24 24" fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>' +
        '<h3>' + (nova ? 'Inscrição confirmada!' : 'Você já está inscrito!') + '</h3>' +
        (seguro
          ? '<p><span class="spinner" aria-hidden="true"></span>Abrindo o Grupo VIP no WhatsApp…</p>' +
            '<a class="btn btn-wa" id="mc-entrar-grupo">Entrar no grupo &rarr;</a>' +
            '<small>Se o WhatsApp não abrir sozinho, toque no botão.</small>'
          : '<p>Nossa equipe vai te enviar o link da sala pelo WhatsApp.</p>') +
      '</div>';
    if (!seguro) return;
    // href atribuído por propriedade (não concatenado no HTML) e já validado
    // contra o formato de convite do WhatsApp acima.
    document.getElementById('mc-entrar-grupo').href = grupoUrl;
    // location.href na mesma aba, nunca window.open: depois de um await o
    // navegador trata window.open como pop-up e bloqueia. No celular o link
    // de convite abre o app do WhatsApp direto. O 1,2 s dá tempo de a pessoa
    // ver a confirmação e de o pixel terminar de enviar o evento.
    setTimeout(() => { window.location.href = grupoUrl; }, 1200);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (enviando || !consent.checked) return;
    const nome = form.elements.nome.value.trim();
    const whatsapp = form.elements.whatsapp.value.trim();
    const email = form.elements.email.value.trim();
    if (nome.length < 2) { erro.textContent = 'Informe seu nome.'; form.elements.nome.focus(); return; }
    if (whatsapp.replace(/\D/g, '').length < 10) { erro.textContent = 'Informe um WhatsApp com DDD.'; form.elements.whatsapp.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { erro.textContent = 'Informe um e-mail válido.'; form.elements.email.focus(); return; }

    enviando = true;
    atualizarBotao();
    erro.textContent = '';
    button.textContent = 'Confirmando…';
    const atribuicao = obterAtribuicao();
    const eventId = gerarEventId();
    try {
      const resposta = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          evento: EVENTO, nome, whatsapp, email, empresa: form.elements.empresa.value,
          consentimento: consent.checked, ...atribuicao,
          eventId, fbp: lerCookie('_fbp'), fbc: obterFbc(atribuicao),
          eventSourceUrl: window.location.href.slice(0, 500),
        }),
        signal: AbortSignal.timeout(12000),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok) {
        const recusa = new Error(corpo.mensagem || 'Não foi possível confirmar sua inscrição.');
        recusa.doServidor = true;
        throw recusa;
      }
      // Só inscrição nova conta. Reinscrição (perdeu o link, clicou de novo)
      // recebe o grupo, mas não dispara conversão -- o servidor também não.
      if (corpo.nova) {
        try {
          // Evento `Lead`, por decisao do Pedro em 05/12: e o evento que ele usa
          // como padrao de conversao em todas as campanhas. `content_name` fica
          // preenchido pra dar pra separar lead de masterclass de lead de franquia
          // no relatorio, ja que agora os dois usam o mesmo nome de evento.
          window.fbq?.('track', 'Lead', { content_name: NOME_CONTEUDO }, { eventID: eventId });
        } catch { /* pixel bloqueado -- o servidor já registrou pela Conversions API */ }
      }
      mostrarSucesso(corpo.grupoUrl, corpo.nova);
    } catch (falha) {
      // Mensagem do servidor já vem em português e diz o que fazer. Falha de
      // rede/timeout chega do navegador em inglês ("Failed to fetch"), então
      // troca por uma frase que o visitante entende.
      erro.textContent = falha?.doServidor
        ? falha.message : 'Não foi possível conectar. Confira sua internet e tente de novo.';
      button.innerHTML = 'Quero participar <span class="arr">&rarr;</span>';
      enviando = false;
      atualizarBotao();
    }
  });

  atualizarBotao();
})();
