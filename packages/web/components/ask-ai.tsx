'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { ArrowUp, BookOpen, Sparkles, ThumbsDown, ThumbsUp, X } from 'lucide-react';

import {
  buildAskFeedbackRequestBody,
  buildAskRequestBody,
  formatAskResponseMessage,
  groupAskCitationsBySource,
  safeCitationUrl,
  isEmptyAskStreamResponse,
  readAskStreamResponse,
  resolveAskFeedbackEndpoint,
  resolveAskStreamEndpoint,
  type AskFeedbackRating,
  type AskCitationSourceGroup,
  type AskApiCitation,
  type AskApiResponse,
} from '@/components/ask-ai-api';
import { getAskDisclaimerText } from '@/components/ask-ai-shared';
import { useAskStreamBuffer } from '@/components/use-ask-stream-buffer';
import { pickLocalizedText } from '@/lib/docs/types';

const AskAIMarkdown = dynamic(() =>
  import('@/components/ask-ai-markdown').then((module) => module.AskAIMarkdown),
);

type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  answerId?: string;
  sessionId?: string;
  citations?: AskApiCitation[];
  feedbackRating?: AskFeedbackRating;
  feedbackStatus?: 'sending' | 'sent' | 'error';
};

type AskAIProps = {
  className?: string;
  currentPageId?: string | null;
  endpointBaseUrl?: string;
  lang?: string;
};

function createMessage(
  role: Message['role'],
  content: string,
  citations: AskApiCitation[] = [],
): Message {
  return {
    id:
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`,
    role,
    content,
    citations,
  };
}

function createIntroMessage(lang: string): Message {
  const intro = pickLocalizedText(lang, {
    zh: '我是根据 Cregis 文档训练的 AI 助手，可以回答支付引擎、WaaS项目和 API 接入问题。',
    zhHant: '我是根據 Cregis 文檔訓練的 AI 助手，可以回答支付引擎、WaaS 專案和 API 接入問題。',
    en: 'I am an AI assistant trained on Cregis documentation. Ask me about payments, WaaS projects, and API integration.',
  });

  return createMessage(
    'assistant',
    `${intro}\n\n${getAskDisclaimerText(lang)}`,
  );
}

function assistantPayloadFromResponse(
  response: AskApiResponse,
  lang: string,
): Pick<Message, 'answerId' | 'content' | 'citations' | 'sessionId'> {
  if (response.type === 'answer') {
    return {
      answerId: response.answer_id,
      content: response.answer_md,
      citations: response.citations ?? [],
      sessionId: response.session_id,
    };
  }

  return {
    content: formatAskResponseMessage(response, lang),
    citations: [],
    sessionId: response.session_id,
  };
}

function citationIdNumber(citationId: string): string {
  return citationId.replace(/^cit_/, '');
}

function citationPath(citation: AskApiCitation): string {
  const parts =
    citation.breadcrumb
      ?.map((item) => item.title)
      .filter((title) => title && title !== citation.title) ?? [];
  return ['Docs', ...parts].join(' › ');
}

function SourceCard({
  group,
}: {
  group: AskCitationSourceGroup;
}) {
  const citation = group.citations[0];
  if (!citation) return null;

  const body = (
    <>
      <div className="mb-2 flex items-center gap-2 text-xs text-fd-muted-foreground">
        <span className="flex shrink-0 items-center gap-1">
          {group.citationIds.map((citationId) => (
            <span
              key={citationId}
              className="inline-flex size-5 items-center justify-center rounded-md bg-[color:var(--atlas-primary,var(--fd-primary))]/10 text-[11px] font-semibold text-[color:var(--atlas-primary,var(--fd-primary))]"
            >
              {citationIdNumber(citationId)}
            </span>
          ))}
        </span>
        <span className="truncate">{citationPath(citation)}</span>
      </div>
      <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fd-foreground">
        <BookOpen className="size-4 shrink-0 text-[color:var(--atlas-primary,var(--fd-primary))]" />
        <span className="truncate">{group.title}</span>
      </div>
    </>
  );

  const className =
    'block rounded-xl border border-[color:var(--docs-divider,var(--fd-border))] bg-white/70 p-3 transition hover:border-[color:var(--atlas-primary,var(--fd-primary))]/35 hover:bg-white';

  const href = safeCitationUrl(group.citations.length === 1 ? citation.url : group.url);

  if (href) {
    return (
      <a href={href} className={className}>
        {body}
      </a>
    );
  }

  return <div className={className}>{body}</div>;
}

function SourceList({
  citations,
  lang,
}: {
  citations: AskApiCitation[];
  lang: string;
}) {
  if (citations.length === 0) return null;
  const sourceGroups = groupAskCitationsBySource(citations);

  return (
    <div className="mt-6">
      <div className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-fd-muted-foreground">
        {pickLocalizedText(lang, { zh: '参考来源', zhHant: '參考來源', en: 'Sources' })}
      </div>
      <div className="space-y-2">
        {sourceGroups.map((group) => (
          <SourceCard
            key={group.key}
            group={group}
          />
        ))}
      </div>
    </div>
  );
}

function IntroCopy({ lang }: { lang: string }) {
  return (
    <div className="mx-auto flex max-w-[28rem] flex-col items-center text-center">
      <Sparkles className="mb-6 size-[72px] text-[#96999d]" strokeWidth={1.6} />
      <h2 className="mb-3 text-[25px] font-bold leading-8 text-[#020304]">Ask AI</h2>
      <p className="max-w-[28rem] text-[15px] leading-[22px] text-[#020304]">
        {pickLocalizedText(lang, {
          zh: '我是根据 Cregis 文档训练的 AI 助手，可以回答支付引擎、WaaS项目和 API 接入问题。',
          zhHant: '我是根據 Cregis 文檔訓練的 AI 助手，可以回答支付引擎、WaaS 專案和 API 接入問題。',
          en: 'I am trained on Cregis documentation and can answer questions about payments, WaaS projects, and API integration.',
        })}
      </p>
    </div>
  );
}

function LoadingCopy({ lang }: { lang: string }) {
  return (
    <div className="flex items-center gap-2 text-[15px] leading-[22px] text-[#7c8086]">
      <Sparkles className="size-4 animate-pulse text-[#96999d]" strokeWidth={1.8} />
      <span>{pickLocalizedText(lang, { zh: '正在思考...', zhHant: '正在思考...', en: 'Thinking...' })}</span>
    </div>
  );
}

function FeedbackControls({
  lang,
  message,
  onFeedback,
}: {
  lang: string;
  message: Message;
  onFeedback: (messageId: string, rating: AskFeedbackRating) => void;
}) {
  if (!message.answerId) return null;

  const isSending = message.feedbackStatus === 'sending';
  const isSent = message.feedbackStatus === 'sent';
  const buttonClass = (rating: AskFeedbackRating) => {
    const active = message.feedbackRating === rating && isSent;
    return [
      'inline-flex size-6 items-center justify-center rounded-md transition',
      active
        ? 'bg-[color:var(--atlas-primary,var(--fd-primary))]/10 text-[color:var(--atlas-primary,var(--fd-primary))]'
        : 'text-[#96999d] hover:bg-black/[0.04] hover:text-[#020304]',
      isSending ? 'cursor-wait opacity-60' : '',
    ].join(' ');
  };

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#96999d]">
      <button
        type="button"
        onClick={() => onFeedback(message.id, 1)}
        disabled={isSending || isSent}
        aria-label={pickLocalizedText(lang, {
          zh: '这个回答有帮助',
          zhHant: '這個回答有幫助',
          en: 'This answer was helpful',
        })}
        title={pickLocalizedText(lang, { zh: '有帮助', zhHant: '有幫助', en: 'Helpful' })}
        className={buttonClass(1)}
      >
        <ThumbsUp className="size-4" />
      </button>
      <button
        type="button"
        onClick={() => onFeedback(message.id, -1)}
        disabled={isSending || isSent}
        aria-label={pickLocalizedText(lang, {
          zh: '这个回答没有帮助',
          zhHant: '這個回答沒有幫助',
          en: 'This answer was not helpful',
        })}
        title={pickLocalizedText(lang, { zh: '没有帮助', zhHant: '沒有幫助', en: 'Not helpful' })}
        className={buttonClass(-1)}
      >
        <ThumbsDown className="size-4" />
      </button>
      {message.feedbackStatus === 'error' ? (
        <span className="text-red-600">
          {pickLocalizedText(lang, {
            zh: '提交失败，请稍后再试',
            zhHant: '提交失敗，請稍後再試',
            en: 'Could not send feedback. Please try again.',
          })}
        </span>
      ) : null}
    </div>
  );
}

function MessageRow({
  message,
  isIntro,
  isLoadingPlaceholder,
  lang,
  onFeedback,
}: {
  message: Message;
  isIntro: boolean;
  isLoadingPlaceholder: boolean;
  lang: string;
  onFeedback: (messageId: string, rating: AskFeedbackRating) => void;
}) {
  if (message.role === 'assistant' && message.content.length === 0 && !isLoadingPlaceholder) {
    return null;
  }

  const isUser = message.role === 'user';

  if (isIntro) {
    return (
      <div className="flex min-h-[430px] items-center justify-center px-12 py-10">
        <IntroCopy lang={lang} />
      </div>
    );
  }

  return (
    <div className={`flex w-full py-4 ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={
          isUser
            ? 'max-w-[26rem] rounded-xl bg-[#f1f2f3] px-4 py-3 text-[15px] font-semibold leading-[22px] text-[#020304]'
            : 'max-w-[34rem] text-[15px] leading-[22px] text-[#020304]'
        }
      >
        {isUser ? (
          <p>{message.content}</p>
        ) : message.content.length > 0 ? (
          <>
            <AskAIMarkdown content={message.content} />
            <SourceList citations={message.citations ?? []} lang={lang} />
            <FeedbackControls lang={lang} message={message} onFeedback={onFeedback} />
          </>
        ) : (
          <LoadingCopy lang={lang} />
        )}
      </div>
    </div>
  );
}

export function AskAI({
  className,
  currentPageId,
  endpointBaseUrl,
  lang = 'en',
}: AskAIProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>(() => [createIntroMessage(lang)]);
  const [isLoading, setIsLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  const appendToMessage = useCallback((id: string, text: string) => {
    setMessages((prev) =>
      prev.map((message) =>
        message.id === id ? { ...message, content: `${message.content}${text}` } : message,
      ),
    );
  }, []);

  const { appendBufferedText, clearBufferedText } = useAskStreamBuffer(appendToMessage);

  const closeDialog = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    clearBufferedText();
    setIsLoading(false);
    setOpen(false);
  }, [clearBufferedText]);

  const clearConversation = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    clearBufferedText();
    setIsLoading(false);
    setInput('');
    setMessages([createIntroMessage(lang)]);
    sessionIdRef.current = null;
  }, [clearBufferedText, lang]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeDialog();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeDialog]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      clearBufferedText();
    };
  }, [clearBufferedText]);

  const replaceMessage = (
    id: string,
    content: string,
    citations: AskApiCitation[] = [],
    answerId?: string,
    sessionId?: string,
  ) => {
    setMessages((prev) =>
      prev.map((message) =>
        message.id === id
          ? {
              ...message,
              answerId,
              citations,
              content,
              sessionId,
              feedbackRating: undefined,
              feedbackStatus: undefined,
            }
          : message,
      ),
    );
  };

  const handleFeedback = useCallback(
    async (messageId: string, rating: AskFeedbackRating) => {
      const target = messages.find((message) => message.id === messageId);
      if (
        !target?.answerId ||
        target.feedbackStatus === 'sending' ||
        target.feedbackStatus === 'sent'
      ) {
        return;
      }

      setMessages((prev) =>
        prev.map((message) =>
          message.id === messageId
            ? { ...message, feedbackRating: rating, feedbackStatus: 'sending' }
            : message,
        ),
      );

      try {
        const response = await fetch(resolveAskFeedbackEndpoint(endpointBaseUrl), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(
            buildAskFeedbackRequestBody({
              answerId: target.answerId,
              currentPageId,
              generated: target.content,
              rating,
              sessionId: target.sessionId ?? sessionIdRef.current,
            }),
          ),
        });

        if (!response.ok) {
          throw new Error(`${response.status} ${response.statusText}`.trim());
        }

        setMessages((prev) =>
          prev.map((message) =>
            message.id === messageId
              ? { ...message, feedbackRating: rating, feedbackStatus: 'sent' }
              : message,
          ),
        );
      } catch {
        setMessages((prev) =>
          prev.map((message) =>
            message.id === messageId
              ? { ...message, feedbackRating: rating, feedbackStatus: 'error' }
              : message,
          ),
        );
      }
    },
    [currentPageId, endpointBaseUrl, messages],
  );

  const handleSubmit = async (event?: FormEvent) => {
    event?.preventDefault();
    const question = input.trim();
    if (!question || isLoading) return;

    const userMessage = createMessage('user', question);
    const assistantMessage = createMessage('assistant', '');
    setMessages((prev) => [...prev, userMessage, assistantMessage]);
    setInput('');
    setIsLoading(true);

    const requestBody = JSON.stringify(
      buildAskRequestBody(question, currentPageId, undefined, null, sessionIdRef.current, lang),
    );
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    try {
      const response = await fetch(resolveAskStreamEndpoint(endpointBaseUrl), {
        method: 'POST',
        headers: {
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Content-Type': 'application/json',
        },
        body: requestBody,
        signal: controller.signal,
      });
      const payload = await readAskStreamResponse(response, {
        onDelta: (text) => {
          appendBufferedText(assistantMessage.id, text);
        },
      });
      if (isEmptyAskStreamResponse(payload) && !controller.signal.aborted) {
        throw new Error(
          pickLocalizedText(lang, {
            zh: '流式连接中断，请重试。',
            zhHant: '串流連線中斷，請重試。',
            en: 'The AI stream was interrupted. Please try again.',
          }),
        );
      }

      const next = assistantPayloadFromResponse(payload, lang);
      if (next.sessionId) {
        sessionIdRef.current = next.sessionId;
      }
      clearBufferedText(assistantMessage.id);
      replaceMessage(
        assistantMessage.id,
        next.content,
        next.citations,
        next.answerId,
        next.sessionId,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      clearBufferedText(assistantMessage.id);
      const message =
        error instanceof Error
          ? error.message
          : pickLocalizedText(lang, {
              zh: '网络请求失败',
              zhHant: '網路請求失敗',
              en: 'Network request failed',
            });
      replaceMessage(
        assistantMessage.id,
        pickLocalizedText(lang, {
          zh: `暂时无法回答：${message}`,
          zhHant: `暫時無法回答：${message}`,
          en: `Unable to answer right now: ${message}`,
        }),
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setIsLoading(false);
      } else {
        clearBufferedText(assistantMessage.id);
      }
    }
  };

  const showIntro = messages.length === 1;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={pickLocalizedText(lang, { zh: '询问 AI', zhHant: '詢問 AI', en: 'Ask AI' })}
        className={
          className ??
          'inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-[color:var(--docs-divider,var(--fd-border))] bg-white px-3 text-[13px] font-medium text-[color:var(--atlas-top-nav-link,var(--fd-primary))] shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:bg-[color:var(--docs-sidebar-hover,var(--fd-muted))] hover:text-fd-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--atlas-primary,var(--fd-ring))]'
        }
      >
        <Sparkles className="size-4" aria-hidden />
        <span>{pickLocalizedText(lang, { zh: '问 AI', zhHant: '問 AI', en: 'Ask AI' })}</span>
      </button>

      {open &&
        createPortal(
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[rgba(2,3,4,0.5)] p-4 backdrop-blur-[40px] sm:p-6">
            <div
              className="relative flex h-[min(768px,calc(100dvh-32px))] w-[min(640px,calc(100vw-32px))] flex-col overflow-hidden rounded-[20px] border border-black/10 bg-[#fafbfc] shadow-[0_8px_24px_rgba(2,3,4,0.2)]"
              onClick={(event) => event.stopPropagation()}
            >
              <div
                className={`flex h-10 shrink-0 items-center justify-between px-3 ${
                  showIntro ? '' : 'border-b border-black/[0.08]'
                }`}
              >
                <span
                  className={`pl-2 pt-1 text-[11px] font-bold uppercase leading-[14px] tracking-normal ${
                    showIntro ? 'text-transparent' : 'text-[#7c8086]'
                  }`}
                >
                  Ask AI
                </span>
                <button
                  type="button"
                  onClick={closeDialog}
                  className="inline-flex size-7 items-center justify-center rounded-full text-[#96999d] transition hover:bg-black/[0.06] hover:text-[#020304]"
                >
                  <X className="size-4" />
                  <span className="sr-only">
                    {pickLocalizedText(lang, { zh: '关闭', zhHant: '關閉', en: 'Close' })}
                  </span>
                </button>
              </div>

              <div ref={scrollRef} className="flex-1 overflow-y-auto px-7 py-3">
                {messages.map((message, index) => {
                  const isInitialIntro = index === 0 && message.role === 'assistant';

                  if (!showIntro && isInitialIntro) {
                    return null;
                  }

                  return (
                    <MessageRow
                      key={message.id}
                      message={message}
                      isIntro={showIntro && isInitialIntro}
                      isLoadingPlaceholder={
                        isLoading &&
                        message.role === 'assistant' &&
                        message.content.length === 0 &&
                        index === messages.length - 1
                      }
                      lang={lang}
                      onFeedback={handleFeedback}
                    />
                  );
                })}
              </div>

              <div className="shrink-0 bg-[#fafbfc] px-7 pb-4 pt-3">
                <form
                  onSubmit={handleSubmit}
                  className="relative min-h-[102px] rounded-[20px] border border-black/[0.12] bg-white p-4 shadow-[0_6px_16px_rgba(2,3,4,0.03)]"
                >
                  <input
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    placeholder={pickLocalizedText(lang, {
                      zh: '输入 Cregis 文档问题...',
                      zhHant: '輸入 Cregis 文檔問題...',
                      en: 'Ask a question about Cregis...',
                    })}
                    className="w-full bg-transparent pr-12 text-[15px] leading-[22px] text-[#020304] placeholder:text-[#96999d] focus-visible:outline-none"
                    autoFocus
                  />
                  <button
                    type="submit"
                    disabled={!input.trim() || isLoading}
                    className="absolute bottom-4 right-4 inline-flex size-9 items-center justify-center rounded-full bg-[color:var(--atlas-primary,var(--fd-primary))] text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:bg-[rgba(31,195,90,0.4)]"
                  >
                    <ArrowUp className="size-5" />
                    <span className="sr-only">
                      {pickLocalizedText(lang, { zh: '发送', zhHant: '發送', en: 'Send' })}
                    </span>
                  </button>
                </form>
                <div className="mt-3 flex items-start justify-between gap-3 px-6 text-center text-[11px] leading-[14px] text-[#96999d]">
                  <span className="min-w-0 flex-1">{getAskDisclaimerText(lang)}</span>
                  {messages.length > 1 ? (
                    <button
                      type="button"
                      onClick={clearConversation}
                      className="shrink-0 rounded-full border border-black/[0.12] bg-white px-3 py-1.5 text-xs font-medium text-[#020304] transition hover:bg-black/[0.04]"
                    >
                      {pickLocalizedText(lang, { zh: '清空', zhHant: '清空', en: 'Clear' })}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
