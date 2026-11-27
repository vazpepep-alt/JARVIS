import { ModuleConfig, VoiceSettings } from "../types/jarvis";

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  ttsEnabled: true,
  ttsEngine: "neural",
  neuralVoice: "Charon",
  voiceURI: "",
  rate: 0.98,
  pitch: 0.78,
  tone: "formal",
  micEnabled: false,
  clapSensitivity: 62,
  requireClapBeforeWake: true,
};

export const DEFAULT_MODULES: ModuleConfig[] = [
  {
    id: "whatsapp",
    name: "WhatsApp — Resumo e Respostas",
    category: "Mensageria Externa",
    description:
      "Estrutura resumos diários de mensagens recebidas, gera rascunhos de resposta com o tom do J.A.R.V.I.S. e organiza fluxos para integração externa.",
    status: "Em configuração",
    requiresExternalAutomation: true,
    externalNote:
      "O navegador não acessa sua conta pessoal do WhatsApp diretamente por segurança. Para automação real de leitura e envio, utilize a WhatsApp Business Cloud API (Meta) ou um orquestrador externo (n8n, Make ou Zapier) conectado ao seu número autorizado.",
    permissionsNeeded: [
      "Conta WhatsApp Business ou acesso autorizado via provedor oficial (Meta Cloud API)",
      "Permissão de Webhook para recebimento de mensagens em tempo real",
      "Aprovação manual antes do envio de mensagens automáticas (recomendado)",
    ],
    setupSteps: [
      "Defina abaixo o contato, grupo ou canal de destino e a frequência desejada de resumo.",
      "No seu orquestrador externo (n8n ou Make), configure o gatilho de nova mensagem recebida no WhatsApp.",
      "Encaminhe o texto recebido para o fluxo de resumo ou cole as mensagens na Base & Calendário para análise imediata pelo J.A.R.V.I.S.",
      "Utilize o modelo de resposta pronto ao lado para manter respostas padronizadas, sem jamais expor senhas ou tokens privados no navegador.",
    ],
    templateLabel: "Estrutura de Automação e Mensagem Pronta",
    templateContent: `{
  "fluxo": "resumo_whatsapp_jarvis",
  "gatilho": "nova_mensagem_recebida",
  "acoes": [
    "1. Agrupar mensagens não lidas por remetente",
    "2. Classificar urgência (Alta / Média / Baixa)",
    "3. Gerar rascunho de resposta educada em português",
    "4. Aguardar confirmação humana antes do disparo"
  ],
  "mensagem_padrao_ausencia": "Olá! Recebi sua mensagem e a registrei na minha agenda de prioridades. Retornarei assim que concluir o compromisso atual."
}`,
    customConfig: {
      targetContactOrChannel: "Meu WhatsApp Pessoal",
      scheduleTime: "18:00",
      autoDraftReplies: true,
      summaryFrequency: "Diário às 18:00",
      whatsappPhone: "",
      whatsappMode: "link",
      whatsappWebhookUrl: "",
      whatsappIncludeAgenda: true,
      whatsappIncludeGrades: true,
      whatsappCustomNote: "",
    },
  },
  {
    id: "lembretes",
    name: "Lembretes Inteligentes",
    category: "Produtividade Local",
    description:
      "Monitora seus compromissos do calendário pessoal e emite alertas visuais e sonoros no painel quando um horário está próximo.",
    status: "Ativada",
    requiresExternalAutomation: false,
    externalNote:
      "Funciona localmente enquanto o painel J.A.R.V.I.S. estiver aberto no navegador. Para notificações em segundo plano no celular, vincule sua agenda a um aplicativo nativo ou webhook externo.",
    permissionsNeeded: [
      "Permissão de Notificações do navegador (opcional, solicitada ao clicar)",
      "Acesso aos eventos cadastrados na aba Base & Calendário",
    ],
    setupSteps: [
      "Cadastre seus compromissos com data e hora na aba Base & Calendário.",
      "Autorize as notificações do navegador caso deseje alertas discretos na área de trabalho.",
      "Peça ao J.A.R.V.I.S. pelo comando 'Quais são meus próximos compromissos?' a qualquer momento.",
    ],
    templateLabel: "Roteiro de Lembrete Automático",
    templateContent: `Regra de Alerta J.A.R.V.I.S.:
- Verificar compromissos do dia atual às 08:00
- Destacar reuniões com menos de 30 minutos de antecedência
- Confirmar local e anotações associadas ao evento`,
    customConfig: {
      scheduleTime: "08:00",
      autoDraftReplies: false,
      summaryFrequency: "15 min antes de cada evento",
    },
  },
  {
    id: "briefing",
    name: "Briefing Matinal",
    category: "Rotina Executiva",
    description:
      "Consolida compromissos do dia, pendências da base documental e foco sugerido logo após o despertar do sistema.",
    status: "Ativada",
    requiresExternalAutomation: false,
    externalNote:
      "Executado sob demanda ou automaticamente via comando rápido no Núcleo HUD com base nos dados armazenados na sua Base Pessoal.",
    permissionsNeeded: [
      "Leitura da Base de Dados Pessoal e Calendário",
      "Síntese de voz (TTS) ativada caso deseje ouvir o relatório falado",
    ],
    setupSteps: [
      "Mantenha seus arquivos de notas e agenda atualizados na aba Base & Calendário.",
      "Ao despertar o sistema com palma + 'acorde', clique em 'Briefing do Dia' ou pergunte 'Qual é a minha agenda de hoje?'.",
    ],
    templateLabel: "Prompt Estruturado de Briefing",
    templateContent: `Solicitação padrão ao J.A.R.V.I.S.:
"Faça um briefing objetivo para hoje considerando meus eventos no calendário pessoal, liste os horários em ordem cronológica e destaque pendências registradas nos meus documentos."`,
    customConfig: {
      scheduleTime: "07:30",
      summaryFrequency: "Ao iniciar o dia",
    },
  },
  {
    id: "webhook",
    name: "Automação Externa & Rotinas",
    category: "Integração Avançada",
    description:
      "Roteiro e esquema de dados para conectar ferramentas externas (n8n, Make, Google Agenda ou Home Assistant) sem expor credenciais.",
    status: "Desativada",
    requiresExternalAutomation: true,
    externalNote:
      "Exige um servidor ou plataforma de automação externa configurada por você. Este painel fornece o contrato JSON seguro para evitar solicitação de senhas ou chaves privadas.",
    permissionsNeeded: [
      "Endpoint HTTPS externo controlado pelo usuário",
      "Credenciais gerenciadas exclusivamente no cofre do orquestrador externo",
    ],
    setupSteps: [
      "Crie um cenário no n8n, Make ou Home Assistant com um gatilho Webhook.",
      "Defina um cabeçalho de autenticação exclusivamente dentro da sua ferramenta externa.",
      "Mapeie os campos do modelo JSON ao lado para registrar eventos ou enviar alertas.",
    ],
    templateLabel: "Esquema JSON de Integração Segura",
    templateContent: `{
  "evento": "rotina_jarvis",
  "origem": "orquestrador_externo",
  "acao": "criar_lembrete",
  "dados": {
    "titulo": "Revisar proposta técnica",
    "data": "2026-11-26",
    "horario": "14:00",
    "observacoes": "Confirmar pauta antes da chamada"
  }
}`,
    customConfig: {
      targetContactOrChannel: "Webhook Externo (n8n / Make)",
      summaryFrequency: "Sob evento",
    },
  },
];
