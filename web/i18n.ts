// UI language. Portuguese is the source text; English is looked up by that exact string.
// The server picks the language (inbox.lang); Shell calls setLang during render.
export type Lang = "pt" | "en";

let current: Lang = "pt";
export const setLang = (l: Lang) => {
	current = l;
};
export const lang = () => current;
/** for toLocaleString / Intl */
export const locale = () => (current === "en" ? "en-US" : "pt-BR");

export const t = (pt: string): string => (current === "en" ? (EN[pt] ?? pt) : pt);

/** t() then fills {name} placeholders */
export const tf = (pt: string, vars: Record<string, string | number>) =>
	t(pt).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

/** item.reason from server/inbox.ts: "label · suffix" pieces plus two templated ones */
export function tReason(r: string) {
	if (current !== "en") return r;
	return r
		.split(" · ")
		.map((p) => {
			const unread = p.match(/^(\d+) não lidas$/);
			if (unread) return `${unread[1]} unread`;
			const inv = p.match(/^convite pendente: mandou (.+)$/);
			if (inv) return `invite pending: sent ${inv[1]}`;
			return t(p);
		})
		.join(" · ");
}

const EN: Record<string, string> = {
	// Parachute's HUD (web/parachute.tsx)
	"{n} confirmado(s) sem evento na agenda: veja no zapzero":
		"{n} confirmed with no calendar event: see zapzero",
	"{n} sem evento": "{n} no event",
	"zapzero fora do ar": "zapzero is down",
	"meta da sessão: {goal}% · já gastou {spent}%: hora de parar":
		"session cap: {goal}% · spent {spent}%: time to stop",
	"próximo:": "next:",
	"nada na fila": "queue empty",
	"pausado · Mac parado": "paused · Mac idle",
	"sessão do Skydive": "Skydive session",
	"Skydive fechado": "Skydive closed",
	"última sessão": "last session",
	"cota da semana: sem dado": "weekly quota: no data",
	"restam {left}% · nesse ritmo acaba {day}": "{left}% left · at this pace it runs out {day}",
	"restam {left}% da semana": "{left}% of the week left",
	"restam {left}% · volta {day}": "{left}% left · resets {day}",
	"{min} min · {spent}% do limite": "{min} min · {spent}% of the limit",
	"nesse ritmo acaba ~{at}": "at this pace it runs out ~{at}",
	"nesse ritmo dura até a cota voltar": "at this pace it lasts until the reset",
	controlando: "driving",
	trocar: "switch",
	"Qual caixa o zapzero controla": "Which inbox zapzero drives",
	"em breve": "soon",
	// server: categories (server/inbox.ts CATEGORIES)
	"Importante ou urgente": "Important or urgent",
	"Essa semana": "This week",
	"Mais de uma semana": "Older than a week",
	"Você está esperando": "Waiting on them",
	"Grupos e lazer": "Groups",
	"Fora da caixa": "Not in the inbox",
	Limpeza: "Cleanup",
	// server: reasons (server/inbox.ts)
	trabalho: "work",
	pessoal: "personal",
	serviço: "service",
	desconhecido: "unknown",
	empresa: "company",
	golpe: "scam",
	fixado: "pinned",
	"grupo parado, você nunca escreveu": "quiet group, you never wrote",
	"grupo parado": "quiet group",
	"sem mensagens sincronizadas há 90+ dias": "no synced messages in 90+ days",
	"aguardando triagem": "awaiting triage",
	"você perguntou": "you asked",
	revisar: "review",
	"nada a fazer": "nothing to do",
	"fora da agenda, você nunca respondeu": "not a contact, you never replied",
	"conversa encerrada": "conversation over",
	"(o Mac só sincronizou os últimos ~3 meses: sem texto desta conversa)":
		"(the Mac only synced the last ~3 months: no text for this chat)",
	// server: built-in tags (server/store.ts BUILTIN_AREAS)
	Clientes: "Clients",
	Time: "Team",
	Investidores: "Investors",
	Parceiros: "Partners",
	Família: "Family",
	Amigos: "Friends",
	"Casa e serviços": "Home & services",
	"Te vendendo algo": "Selling to you",
	Outros: "Other",
	// server: profile topics (server/profile.ts PROFILE_TOPICS)
	Você: "You",
	"nome e sobrenome, como te chamam, onde e quando nasceu, de onde é a família":
		"full name, what people call you, where and when you were born, where your family is from",
	"Onde você mora": "Where you live",
	"cidade, bairro, com quem mora": "city, neighborhood, who you live with",
	Trabalho: "Work",
	"empresa, cargo, o que faz, com quem trabalha": "company, role, what you do, who you work with",
	"parceira ou parceiro, filhos, pais, irmãos: nomes e como aparecem no WhatsApp":
		"partner, kids, parents, siblings: names and how they show up in WhatsApp",
	"Pessoas que importam": "People who matter",
	"um por linha: nome — quem é pra você": "one per line: name — who they are to you",
	"Projetos e assuntos do momento": "Current projects and topics",
	"o que está rolando agora": "what's going on right now",
	"Rotina e interesses": "Routine and interests",
	"esportes, hobbies, horários, compromissos fixos": "sports, hobbies, schedule, fixed commitments",
	Idiomas: "Languages",
	"em que língua fala com quem": "which language you speak with whom",
	"qualquer coisa que ajude a entender suas conversas":
		"anything that helps make sense of your chats",
	// api.ts ago()
	agora: "now",
	meses: "months",
	// app.tsx: shell + sidebar
	"Falta o token": "Missing token",
	"Abra o painel com": "Open the panel with",
	"(o token está em": "(the token is in",
	"Sem acesso ao Mac": "Can't reach the Mac",
	"Token inválido.": "Invalid token.",
	"O Mac está desligado ou fora do tailnet.": "The Mac is off or outside the tailnet.",
	Pendências: "Pending",
	"Resumo dos grupos": "Group digest",
	Desempenho: "Performance",
	// who is waiting, by day (web/stats.tsx WaitingGrid)
	"Ninguém esperando você": "Nobody waiting on you",
	"1 pessoa esperando": "1 person waiting",
	"{n} pessoas esperando": "{n} people waiting",
	"a mais antiga há {t}": "the oldest for {t}",
	"{n} antes deste ano": "{n} from before this year",
	"pelo dia da última mensagem que você não respondeu":
		"by the day of the last message you didn't answer",
	"{n} esperando": "{n} waiting",
	"+{n} outras": "+{n} more",
	Todas: "All",
	Feitas: "Done",
	"Seu perfil": "Your profile",
	"atualizando…": "refreshing…",
	"lido há {t}": "read {t} ago",
	"sem leitura": "not read yet",
	"Ler o WhatsApp de novo": "Read WhatsApp again",
	"IA nas últimas 24 h:": "AI in the last 24 h:",
	"Buscar nome  /": "Search name  /",
	"Nenhuma conversa com esse nome.": "No chat by that name.",
	Tags: "Tags",
	Caixa: "Inbox",
	Mais: "More",
	Não: "No",
	// app.tsx: category + focus
	"{name}: arquivada no WhatsApp": "{name}: archived in WhatsApp",
	"{n} marcadas para arquivar": "{n} marked to archive",
	"{n} resolvidas": "{n} done",
	"Marcar todas": "Select all",
	"Conectar ao Claude": "Connect to Claude",
	"E-mail principal: vai nos convites": "Primary e-mail: used in invites",
	"Marcar como principal": "Make primary",
	"Compromissos com dia e hora que apareceram nas conversas e não estão na sua agenda. Diga o que falta, aceite, e o seu Claude marca no calendário e convida quem você marcar.":
		"Meetings with a day and time that came up in your chats and aren't in your calendar. Fill in what's missing, accept, and your Claude books it and invites who you tick.",
	"Estava na sua agenda e saiu: marcar de novo?":
		"It was in your calendar and isn't anymore: book it again?",
	"Falta o e-mail de {name} pro convite.": "{name}'s e-mail is missing for the invite.",
	"Me passa seu e-mail pra eu mandar o convite?": "Could you send me your e-mail for the invite?",
	"Aberto no WhatsApp: aperte Enter lá": "Opened in WhatsApp: press Enter there",
	"Texto copiado: cole na conversa": "Text copied: paste it in the chat",
	"Pedir no WhatsApp": "Ask in WhatsApp",
	ou: "or",
	Usar: "Use",
	"convidar {e}": "invite {e}",
	"Contatos e e-mails": "Contacts and e-mails",
	"O e-mail de cada pessoa, pra convidar sem perguntar. Vem dos Contatos do Mac, do que a pessoa escreveu na conversa e dos convidados das suas reuniões, que o seu Claude procura no calendário.":
		"Each person's e-mail, to invite them without asking. It comes from the Mac's Contacts, from what they wrote in the chat and from your meetings' guests, which your Claude looks up in your calendar.",
	"{a} de {b} com e-mail.": "{a} of {b} with an e-mail.",
	"Manda os mais próximos sem e-mail pro seu Claude procurar nos convidados do calendário":
		"Sends the closest people with no e-mail to your Claude, to look for them among your calendar's guests",
	"Procurando no calendário…": "Searching your calendar…",
	"Buscar no calendário ({n})": "Search the calendar ({n})",
	"Nada a buscar": "Nothing to search",
	"Última busca: {f} e-mails para {a} pessoas.": "Last search: {f} e-mails for {a} people.",
	"Filtrar por nome ou número": "Filter by name or number",
	"Sugestões ({n})": "Suggestions ({n})",
	"Mais próximos primeiro": "Closest first",
	"Contatos do Mac": "Mac Contacts",
	"na conversa": "in the chat",
	calendário: "calendar",
	você: "you",
	Confirmar: "Confirm",
	"Não é": "Not them",
	"não achei no calendário": "not found in the calendar",
	"sem e-mail": "no e-mail",
	"e-mail": "e-mail",
	"Desmarcar todas": "Select none",
	marca: "selects",
	"Arquivar {n}": "Archive {n}",
	"Marcar {name}": "Select {name}",
	"{name}: ignorada para sempre": "{name}: ignored for good",
	"{name}: resolvida": "{name}: done",
	"{name}: pulada até chegar mensagem nova": "{name}: skipped until a new message arrives",
	"criando o evento no seu calendário": "creating the event in your calendar",
	"Lendo…": "Reading…",
	"Carregando o inbox do Mac.": "Loading the inbox from the Mac.",
	"Carregando.": "Loading.",
	rascunho: "draft",
	"Zerado. 🎉": "All clear. 🎉",
	"{a} de {b}": "{a} of {b}",
	"Nada aqui": "Nothing here",
	"Escolha outra categoria.": "Pick another category.",
	"Escolha uma conversa": "Pick a chat",
	"Clique para abrir no WhatsApp.": "Click to open it in WhatsApp.",
	desfazer: "undo",
	"Ir para conversa": "Go to chat",
	"O Mac não tem o texto desta conversa (só sincroniza ~3 meses).":
		"The Mac doesn't have this chat's text (it only syncs ~3 months).",
	convidar: "invite",
	Arquivar: "Archive",
	"Arquivar {name}": "Archive {name}",
	Resolvida: "Done",
	Pular: "Skip",
	"Ignorar sempre": "Always ignore",
	// snooze (web/snooze.tsx)
	Adiar: "Snooze",
	Adiados: "Snoozed",
	adia: "snooze",
	desfaz: "undo",
	"Amanhã, 9h": "Tomorrow, 9 AM",
	"Em 3 dias, 9h": "In 3 days, 9 AM",
	"Próxima semana: segunda, 9h": "Next week: Monday, 9 AM",
	"Em 2 semanas": "In 2 weeks",
	"Escolher data e hora": "Pick a date and time",
	"Data e hora": "Date and time",
	"Adiar: volta para o topo da lista. Uma mensagem nova traz antes.":
		"Snooze: it comes back to the top of its list. A new message brings it back sooner.",
	"{name}: adiada até {d}": "{name}: snoozed until {d}",
	"volta {d}": "back {d}",
	"Voltar agora": "Bring back now",
	"Adiados: voltam na hora marcada ou com mensagem nova":
		"Snoozed: back at the set time or with a new message",
	"Fora das listas até a hora marcada, ou até chegar mensagem nova. Só no zapzero: nada foi arquivado nem marcado como lido.":
		"Out of the lists until the set time, or until a new message arrives. zapzero only: nothing was archived or marked as read.",
	"Nada adiado. Adie qualquer item com Z.": "Nothing snoozed. Snooze any item with Z.",
	Filtros: "Filters",
	Fechar: "Close",
	"Voltar para a lista": "Back to the list",
	"Copia um pedido para o seu Claude. Cole no Claude Code.":
		"Copies a request for your Claude. Paste it into Claude Code.",
	"Copiado: cole no Claude Code": "Copied: paste it into Claude Code",
	Copiado: "Copied",
	"Copiar instruções": "Copy instructions",
	'Conecte o zapzero ao meu Claude Code: leia https://zapzero.dev/llms.txt e siga a seção "Connect your Claude". Sem internet, o mesmo arquivo está em http://127.0.0.1:8810/llms.txt.':
		'Connect zapzero to my Claude Code: read https://zapzero.dev/llms.txt and follow "Connect your Claude". Offline, the same file is at http://127.0.0.1:8810/llms.txt.',
	// app.tsx: done
	respondida: "replied",
	resolvida: "done",
	pulada: "skipped",
	arquivar: "archive",
	"ignorada sempre": "always ignored",
	"criando o evento…": "creating the event…",
	"no calendário:": "on the calendar:",
	"evento não criado:": "event not created:",
	"erro no evento:": "event error:",
	"Nada ainda.": "Nothing yet.",
	// app.tsx: voice
	"Li suas mensagens e anotei quem você é. Confere antes da triagem usar isso?":
		"I read your messages and noted who you are. Check it before triage uses it?",
	"Conferir →": "Review →",
	"A IA leu suas mensagens, suas conversas mais ativas e seus grupos, e escreveu isto. A triagem e os resumos seguem esse texto: aceite ou ajuste cada parte.":
		"The AI read your messages, your most active chats and your groups, and wrote this. Triage and summaries follow it: accept or adjust each part.",
	"A triagem e os resumos seguem este texto. Mude quando quiser.":
		"Triage and summaries follow this text. Change it whenever you like.",
	"Depois do primeiro scan a IA preenche isto a partir das suas conversas.":
		"After the first scan the AI fills this in from your chats.",
	"Quem é você": "Who you are",
	"Como você escreve": "How you write",
	"Tamanho, tom, pontuação, emoji, expressões suas. Um tópico por linha.":
		"Length, tone, punctuation, emoji, your own expressions. One point per line.",
	Aceitar: "Accept",
	Salvar: "Save",
	"Ler minhas conversas de novo": "Read my chats again",
	"Salvo.": "Saved.",
	"Ler de novo substitui tudo pelo que a IA sugerir agora.":
		"Reading again replaces everything with what the AI suggests now.",
	"Aprendido com {n} respostas que você mudou": "Learned from {n} replies you edited",
	"Adicionar ao meu jeito": "Add to my voice",
	Descartar: "Discard",
	// agenda.tsx
	"Precisa do Claude Code instalado, com um conector de calendário.":
		"Needs Claude Code installed, with a calendar connector.",
	"Nada proposto agora.": "Nothing proposed right now.",
	Marcados: "Booked",
	"Você para": "You to",
	"seu Claude está marcando…": "your Claude is booking it…",
	marcado: "booked",
	" · convidou {g}": " · invited {g}",
	"não deu: {r}": "failed: {r}",
	Marcar: "Book",
	// digest.tsx
	ruído: "noise",
	leve: "light",
	"vale ler": "worth reading",
	"precisa de você": "needs you",
	"Uma vez por semana o seu Claude lê os grupos mais movimentados e resume o que rolou e o que envolve você.":
		"Once a week your Claude reads your busiest groups and sums up what happened and what involves you.",
	" Últimos 7 dias, gerado {when}.": " Last 7 days, generated {when}.",
	"Lendo os grupos…": "Reading the groups…",
	"Gerar agora": "Generate now",
	"Ainda não tem resumo. Ele sai sozinho na próxima leitura, ou clique em Gerar agora.":
		"No digest yet. It comes out on its own at the next read, or click Generate now.",
	"{n} suas": "{n} yours",
	"Você:": "You:",
	// stats.tsx
	"Contatos salvos": "Saved contacts",
	Desconhecidos: "Unknown",
	Grupos: "Groups",
	"lendo…": "reading…",
	'Últimas 13 semanas, pela semana em que alguém puxou conversa com você. Conta como "puxou" a mensagem que chega depois da sua e depois de 1 h de silêncio, pra que um papo ao vivo não vire dezenas de cobranças.':
		'Last 13 weeks, by the week someone reached out to you. A "reach-out" is a message that arrives after yours and after 1 h of silence, so a live back-and-forth doesn\'t count as dozens of them.',
	"contatos respondidos em 24 h": "contacts answered within 24 h",
	"{n} pts vs. 4 semanas antes": "{n} pts vs. the 4 weeks before",
	"4 semanas fechadas": "4 complete weeks",
	"tempo típico de resposta": "typical response time",
	"mediana, contatos · esta semana {h}": "median, contacts · this week {h}",
	"ficaram sem resposta": "went unanswered",
	"contatos e desconhecidos, 4 semanas": "contacts and unknown, 4 weeks",
	"não lidas em conversas": "unread in chats",
	"{g} em grupos · {u} resolvidas no zapzero esta semana":
		"{g} in groups · {u} handled in zapzero this week",
	"Respondido em 24 h": "Answered within 24 h",
	"% das vezes em que alguém puxou conversa": "% of the times someone reached out",
	"Ficaram sem resposta": "Went unanswered",
	"Alguém puxou conversa e você nunca escreveu depois":
		"Someone reached out and you never wrote back",
	"Tempo típico de resposta": "Typical response time",
	"Mediana em horas, quando você respondeu": "Median in hours, when you answered",
	Volume: "Volume",
	"Vezes em que alguém puxou conversa, por semana": "Times someone reached out, per week",
	"Semana a semana": "Week by week",
	"Contatos salvos · a semana atual ainda está aberta":
		"Saved contacts · the current week is still open",
	semana: "week",
	puxaram: "reached out",
	"em 24 h": "in 24 h",
	"em 7 dias": "in 7 days",
	"sem resposta": "unanswered",
	típico: "typical",
	recebidas: "received",
	enviadas: "sent",
	"(aberta)": "(open)",
	aberta: "open",
	"= sem. passada": "= last week",
	"vs. semana passada": "vs. last week",
	"vs. a janela de 4 semanas que fechou uma semana antes":
		"vs. the 4-week window that closed one week earlier",
	"Desempenho: abrir": "Performance: open",
	"Você responde contatos {x}× mais rápido que desconhecidos":
		"You answer contacts {x}× faster than unknown numbers",
	"Você responde desconhecidos {x}× mais rápido que contatos":
		"You answer unknown numbers {x}× faster than contacts",
	"Contatos em 24 h: {n} pts vs. as 4 semanas anteriores":
		"Contacts within 24 h: {n} pts vs. the 4 weeks before",
	"Melhor semana: {d}, {p}% dos contatos respondidos em 24 h":
		"Best week: {d}, {p}% of contacts answered within 24 h",
	"Grupos: {p}% respondidos em 24 h": "Groups: {p}% answered within 24 h",
	"Agente Skydive": "Skydive agent",
	"instruções em": "instructions at",
	"semana de {d}": "week of {d}",
	// review flow (web/app.tsx Review)
	"Decisões pendentes": "Pending decisions",
	"Em jogo:": "At stake:",
	"arquivando no WhatsApp…": "archiving in WhatsApp…",
	"Não arquivou:": "Not archived:",
	"{name}: arquivada no WhatsApp (conferido)": "{name}: archived in WhatsApp (checked)",
	"{name}: {why}": "{name}: {why}",
	produtiva: "productive",
	incompleta: "incomplete",
	resignada: "resigned",
	cínica: "cynical",
	"sem sinal": "no signal",
	"Sem leitura de tom ainda (sai na próxima triagem).":
		"No tone reading yet (comes with the next triage).",
	"Evidência insuficiente para dizer o tom.": "Not enough evidence to read the tone.",
	"Evidência insuficiente para dizer o tom (palpite fraco: {tom}, {p}%).":
		"Not enough evidence to read the tone (weak guess: {tom}, {p}%).",
	"Provavelmente {tom} ({p}%)": "Probably {tom} ({p}%)",
	"última mensagem {d}": "last message {d}",
	"esperando desde {d} ({t})": "waiting since {d} ({t})",
	"Não arquivou no WhatsApp. A conversa continua aqui.":
		"Not archived in WhatsApp. The chat stays here.",
	"Por que está aqui": "Why it is here",
	"sem triagem ainda": "not triaged yet",
	"lido na conversa": "read in the chat",
	"inferência da triagem": "triage inference",
	"Borda contínua: lido na conversa. Tracejada: inferência.":
		"Solid border: read in the chat. Dashed: inference.",
	"Evidência insuficiente: as mensagens que o Mac tem não bastam para entender o assunto. Leia no WhatsApp.":
		"Not enough evidence: the messages on this Mac don't explain the subject. Read it in WhatsApp.",
	"Você decide": "You decide",
	"a conversa não diz": "the chat doesn't say",
	Contexto: "Context",
	"A conversa não mostra quem é nem o histórico.":
		"The chat doesn't show who this is or the history.",
	"O que pediu": "What they asked",
	"Nada explícito.": "Nothing explicit.",
	"O que falta você responder": "What you still owe",
	"Nada pendente.": "Nothing pending.",
	Resumo: "Summary",
	"Ainda sem resumo para a última mensagem: sai no próximo refresh. Abaixo, a última mensagem como está.":
		"No summary for the last message yet: it comes with the next refresh. Below, the last message as is.",
	"última mensagem, {d}:": "last message, {d}:",
	Tom: "Tone",
	inferência: "inference",
	"Sinais observados": "Observed signals",
	"o que sustenta a leitura": "what the reading rests on",
	"Próximo passo": "Next step",
	sugestão: "suggestion",
	"Ao resolver, garantir a call no calendário com":
		"On resolve, make sure the call is in the calendar with",
	"Abrir no WhatsApp": "Open in WhatsApp",
	pula: "skip",
	"ignora sempre": "ignore forever",
	"Arquivando…": "Archiving…",
	"Tentar de novo": "Try again",
	Próxima: "Next",
	"Responda no WhatsApp. Arquivar só tira daqui quando o WhatsApp mostra a conversa arquivada.":
		"Reply in WhatsApp. Archive leaves this list only once WhatsApp shows the chat archived.",
	"Sem número: arquivar daqui não funciona. Arquive no WhatsApp; ela sai daqui na próxima leitura.":
		"No number: archiving from here doesn't work. Archive it in WhatsApp; it leaves on the next read.",
	// missed.tsx: confirmed meetings with no calendar event
	"Confirmados sem evento na agenda": "Confirmed, not on your calendar",
	"Sem evento na agenda": "Not on your calendar",
	"Você combinou nas conversas e não há evento no calendário.":
		"You agreed to these in chats and there is no calendar event.",
	"Não consegui procurar compromissos nas conversas: {why}":
		"Couldn't look for meetings in your chats: {why}",
	"Não consegui conferir a agenda: {why}. Os itens ficam aqui até você decidir.":
		"Couldn't check your calendar: {why}. Items stay here until you decide.",
	"Mostrar menos": "Show less",
	"Ver todos os {n}": "See all {n}",
	hoje: "today",
	amanhã: "tomorrow",
	grupo: "group",
	"seu Claude está criando o evento…": "your Claude is creating the event…",
	"convida {e}": "invites {e}",
	"só na sua agenda, sem convidados": "only on your calendar, no guests",
	"Criar evento": "Create event",
	"Já está na agenda": "Already on my calendar",
	"Não é compromisso": "Not a meeting",
	"Abrir a conversa no WhatsApp": "Open the chat in WhatsApp",
	Conversa: "Chat",
	"você disse que já está na agenda": "you said it is on your calendar",
	"já estava na agenda": "was already on your calendar",
	// app.tsx: short sidebar labels
	Decisões: "Decisions",
	Urgente: "Urgent",
	"Esta semana": "This week",
	"Mais antigas": "Older",
	Esperando: "Waiting on them",
	Resumos: "Summaries",
	Contatos: "Contacts",
	"Conversas de Urgente, Esta semana e Mais antigas com uma decisão sua pendente":
		"Chats from Urgent, This week and Older with a decision pending on you",
	"Compromissos achados nas conversas, para marcar ou descartar":
		"Meetings found in your chats, to book or dismiss",
	// Extensão do navegador (web/extension.tsx)
	"Extensão do navegador": "Browser extension",
	"Traz o LinkedIn de quem está na conversa: cargo, empresa, experiência. A extensão faz no seu navegador, com o seu login, as mesmas chamadas que o site do LinkedIn faz, só quando você pede. O cookie fica no navegador; o zapzero recebe só o resultado.":
		"Brings the LinkedIn of whoever is in the chat: role, company, experience. The extension makes, in your browser and with your login, the same calls LinkedIn's site makes, only when you ask. The cookie stays in the browser; zapzero gets only the result.",
	Conectada: "Connected",
	"Desconectada · vista há {t}": "Disconnected · last seen {t} ago",
	"Não pareada": "Not paired",
	Extensão: "Extension",
	logado: "logged in",
	"não logado: entre em linkedin.com no Comet": "not logged in: log in at linkedin.com in Comet",
	Hoje: "Today",
	"{n} de {max} chamadas": "{n} of {max} calls",
	"LinkedIn pediu para parar: pausado até {t}": "LinkedIn asked to stop: paused until {t}",
	"No Comet, abra": "In Comet, open",
	"(ou": "(or",
	") e ligue o Modo do desenvolvedor, no canto de cima.":
		") and turn on Developer mode, at the top.",
	"Clique em Carregar sem compactação (Load unpacked) e escolha a pasta":
		"Click Load unpacked and pick the folder",
	"Mostrar no Finder": "Show in Finder",
	"Copiar caminho": "Copy path",
	"Pareie: o botão abre uma página do zapzero no Comet e a extensão se conecta sozinha.":
		"Pair: the button opens a zapzero page in Comet and the extension connects by itself.",
	"Parear de novo": "Pair again",
	Parear: "Pair",
	"Esteja logado no LinkedIn no Comet. Pronto: em cada conversa aparece Buscar no LinkedIn.":
		"Be logged in to LinkedIn in Comet. Done: every chat shows Search LinkedIn.",
	"Para proteger a sua conta: só busca quando você ou o seu agente pede, no máximo 1 chamada a cada 3 s e {max} por dia, guarda as respostas por 7 dias e para por horas se o LinkedIn reclamar.":
		"To protect your account: it searches only when you or your agent ask, at most 1 call every 3 s and {max} a day, keeps answers for 7 days and stops for hours if LinkedIn complains.",
	"Buscar no LinkedIn": "Search LinkedIn",
	"Ninguém com esse nome.": "Nobody by that name.",
	"{n} conexões em comum": "{n} mutual connections",
	atual: "present",
	Experiência: "Experience",
	Formação: "Education",
	// Trilho (sidebar, overview, Você)
	"Fechar o menu": "Close the menu",
	"Abrir o menu": "Open the menu",
	"Menu do zapzero": "zapzero menu",
	Telas: "Screens",
	zerada: "empty",
	"Combinados sem evento e compromissos achados nas conversas":
		"Meetings with no event, and plans found in chats",
	"sem evento": "with no event",
	"Você respondeu e espera a outra pessoa": "You answered and wait on them",
	"{n} hoje": "{n} today",
	"perfil, extensão, ajustes": "profile, extension, settings",
	novo: "new",
	"Parachute: sua sessão com o Skydive": "Parachute: your session with Skydive",
	"sessão ativa": "session on",
	"Desempenho: {v} dos contatos respondidos em 24 h":
		"Performance: {v} of contacts answered within 24 h",
	"respondidos em 24 h": "answered in 24 h",
	"Buscar conversa pelo nome": "Find a chat by name",
	Buscar: "Search",
	"Lista: {l}": "List: {l}",
	"Nada em {l}.": "Nothing in {l}.",
	"Próxima: {l} ({n})": "Next: {l} ({n})",
	"Nada aqui.": "Nothing here.",
	"Conversa: {name}": "Chat: {name}",
	"Antes da próxima mensagem": "Before the next message",
	"Esperando eles": "Waiting on them",
	Agenda: "Agenda",
	"Resumos dos grupos": "Group summaries",
	Pessoas: "People",
	"Listas da Caixa": "Inbox lists",
	"Caixa zerada": "Inbox zero",
	"Zerada.": "Zero.",
	"Nada para responder agora.": "Nothing to answer now.",
	"1 conversa fechada hoje.": "1 chat closed today.",
	"{n} conversas fechadas hoje.": "{n} chats closed today.",
	"A próxima volta às {h}.": "The next one is back at {h}.",
	"A próxima volta {d}.": "The next one is back {d}.",
	"Fechadas hoje": "Closed today",
	"todas as feitas": "everything done",
	"Desfazer {name}": "Undo {name}",
	"Volta hoje": "Back today",
	"Próxima volta": "Next back",
	"1 adiado": "1 snoozed",
	"{n} adiados": "{n} snoozed",
	"Depois:": "Then:",
	"Nada adiado. Z adia a conversa aberta.": "Nothing snoozed. Z snoozes the open chat.",
	"Te devem resposta": "Owe you a reply",
	"Ninguém te deve resposta.": "Nobody owes you a reply.",
	"Nos grupos, enquanto isso": "Meanwhile, in the groups",
	"{n} resumos": "{n} summaries",
	"Atalhos de teclado": "Keyboard shortcuts",
	Semana: "Week",
	Antigas: "Older",
	"pulada até mensagem nova": "skipped until a new message",
	"arquivada no WhatsApp": "archived in WhatsApp",
	"Seu perfil, a extensão, o Parachute, o Claude e como o zapzero está lendo.":
		"Your profile, the extension, Parachute, Claude and how zapzero is reading.",
	"Você e o zapzero": "You and zapzero",
	"quem você é e como escreve: a triagem segue isso":
		"who you are and how you write: the triage follows it",
	"LinkedIn com a sua sessão": "LinkedIn with your own session",
	Agentes: "Agents",
	"sua sessão com o Skydive: tempo e cota da semana":
		"your session with Skydive: time and the week's quota",
	Leitura: "Reading",
	"IA nas últimas 24 h": "AI in the last 24 h",
	"1 combinado ainda sem evento": "1 meeting still with no event",
	"{n} combinados ainda sem evento": "{n} meetings still with no event",
	"Já está": "Already there",
	Responder: "Answer",
	Acompanhar: "Follow up",
	Consultar: "Look up",
};
