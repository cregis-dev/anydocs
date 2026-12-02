import type { OpenApiOperation, ResolvedMediaType, ResolvedSchema, TryItConfig } from '@anydocs/core';

import { InlineMarkdown } from '@/components/docs/openapi/inline-markdown';
import { TryItPanel } from '@/components/docs/openapi/try-it-panel';
import { MethodBadge } from '@/components/docs/openapi/method-badge';
import { ParamTable } from '@/components/docs/openapi/param-table';
import { SchemaView } from '@/components/docs/openapi/schema-view';
import { formatExampleValue } from '@/components/docs/openapi/schema-format';
import { synthesizeExample } from '@/components/docs/openapi/schema-example';
import { pickLocalizedText, type DocsLang } from '@/lib/docs/types';

type SchemaDict = Record<string, ResolvedSchema>;
type ExampleItem = { label: string; value: unknown };

function MediaSchemas({
  contents,
  schemas,
  showRequired,
  lang,
}: {
  contents: ResolvedMediaType[];
  schemas: SchemaDict;
  showRequired?: boolean;
  lang: DocsLang;
}) {
  const withSchema = contents.filter((content) => content.schema);
  if (withSchema.length === 0) {
    return null;
  }
  return (
    <div className="space-y-3">
      {withSchema.map((content, index) => (
        <div key={`${content.mediaType}:${index}`} className="space-y-1.5">
          <code className="font-mono text-[11px] text-fd-muted-foreground">{content.mediaType}</code>
          <div className="rounded-lg border border-[color:var(--fd-border)] p-3">
            <SchemaView schema={content.schema!} schemas={schemas} showRequired={showRequired} lang={lang} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-fd-foreground">{title}</h2>
      {children}
    </section>
  );
}

function RequestSubsection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-fd-foreground">{title}</h3>
      {children}
    </section>
  );
}

function ExampleCard({ title, items }: { title: string; items: ExampleItem[] }) {
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="overflow-hidden rounded-xl border border-[color:var(--fd-border)] bg-[#0f172a] shadow-sm">
      <div className="border-b border-white/10 px-4 py-2.5 text-[12px] font-semibold text-slate-200">{title}</div>
      <div className="space-y-3 p-4">
        {items.map((item, index) => (
          <div key={index} className="space-y-1">
            <p className="font-mono text-[11px] text-slate-400">{item.label}</p>
            <pre className="overflow-x-auto font-mono text-[12px] leading-5 text-slate-100">
              {formatExampleValue(item.value)}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}

function collectExamples(
  operation: OpenApiOperation,
  schemas: SchemaDict,
): { request: ExampleItem[]; responses: ExampleItem[] } {
  const examplesFor = (content: ResolvedMediaType, label: string): ExampleItem[] => {
    if (content.examples?.length) {
      return content.examples.map((example) => ({
        label: `${label} · ${example.summary ?? example.name}`,
        value: example.value,
      }));
    }
    const value = content.example !== undefined ? content.example : synthesizeExample(content.schema, schemas);
    return value === null || value === undefined ? [] : [{ label, value }];
  };

  const request = (operation.requestBody?.contents ?? [])
    .flatMap((content) => examplesFor(content, content.mediaType));
  const responses = operation.responses
    .flatMap((response) =>
      response.contents.flatMap((content) => examplesFor(content, `${response.status} · ${content.mediaType}`)),
    );
  return { request, responses };
}

export function OperationView({
  operation,
  schemas,
  lang,
  tryIt,
  sourceId,
}: {
  operation: OpenApiOperation;
  schemas: SchemaDict;
  lang: DocsLang;
  tryIt?: TryItConfig;
  sourceId?: string;
}) {
  const pathParams = operation.parameters.filter((param) => param.in === 'path');
  const queryParams = operation.parameters.filter((param) => param.in === 'query');
  const headerParams = operation.parameters.filter((param) => param.in === 'header');

  const { request: requestExamples, responses: responseExamples } = collectExamples(operation, schemas);
  const hasExamples = requestExamples.length > 0 || responseExamples.length > 0;
  const isWebhook = operation.kind === 'webhook';
  // 仅可调用接口（非 webhook）且配置开启时显示 Try-it
  const showTryIt = Boolean(tryIt?.enabled) && operation.kind === 'endpoint' && Boolean(sourceId);
  const showColumns = hasExamples || showTryIt;
  const hasRequestContent = operation.parameters.length > 0 || Boolean(operation.requestBody);
  const requestBodyTitle = isWebhook
    ? pickLocalizedText(lang, { zh: '回调载荷', zhHant: '回調載荷', en: 'Callback Payload' })
    : pickLocalizedText(lang, { zh: '请求体', zhHant: '請求體', en: 'Request Body' });

  const main = (
    <div className="min-w-0 space-y-8 xl:flex-1">
      {operation.description ? <InlineMarkdown>{operation.description}</InlineMarkdown> : null}

      {hasRequestContent ? (
        <Section title={pickLocalizedText(lang, { zh: '请求', zhHant: '請求', en: 'Request' })}>
          <ParamTable title={pickLocalizedText(lang, { zh: '路径参数', zhHant: '路徑參數', en: 'Path' })} params={pathParams} />
          <ParamTable title={pickLocalizedText(lang, { zh: '查询参数', zhHant: '查詢參數', en: 'Query' })} params={queryParams} />
          <ParamTable title={pickLocalizedText(lang, { zh: '请求头', zhHant: '請求標頭', en: 'Headers' })} params={headerParams} />
          {operation.requestBody ? (
            <RequestSubsection title={requestBodyTitle}>
              {operation.requestBody.required && !isWebhook ? (
                <p className="text-[12px] font-medium text-red-600">required</p>
              ) : null}
              {operation.requestBody.description ? (
                <InlineMarkdown>{operation.requestBody.description}</InlineMarkdown>
              ) : null}
              <MediaSchemas contents={operation.requestBody.contents} schemas={schemas} showRequired={!isWebhook} lang={lang} />
            </RequestSubsection>
          ) : null}
        </Section>
      ) : null}

      {operation.responses.length > 0 ? (
        <Section title={pickLocalizedText(lang, { zh: '响应', zhHant: '回應', en: 'Responses' })}>
          <div className="space-y-4">
            {operation.responses.map((response) => (
              <div key={response.status} className="space-y-2">
                <div className="flex items-baseline gap-2">
                  <code className="font-mono text-[14px] font-semibold text-fd-foreground">{response.status}</code>
                  {response.description ? (
                    <span className="text-[13px] text-fd-muted-foreground">{response.description}</span>
                  ) : null}
                </div>
                <MediaSchemas contents={response.contents} schemas={schemas} lang={lang} />
              </div>
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );

  const aside = showColumns ? (
    <aside className="mt-8 space-y-4 xl:mt-0 xl:w-[400px] xl:shrink-0 xl:sticky xl:top-24 xl:h-fit">
      {showTryIt && sourceId ? (
        <TryItPanel
          lang={lang}
          sourceId={sourceId}
          operation={operation}
          schemas={schemas}
          auth={tryIt?.auth ?? { type: 'none' }}
        />
      ) : null}
      <ExampleCard title={pickLocalizedText(lang, { zh: '请求示例', zhHant: '請求範例', en: 'Request example' })} items={requestExamples} />
      <ExampleCard title={pickLocalizedText(lang, { zh: '响应示例', zhHant: '回應範例', en: 'Response example' })} items={responseExamples} />
    </aside>
  ) : null;

  return (
    <article className="space-y-8">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {isWebhook ? (
            <MethodBadge method="WEBHOOK" />
          ) : (
            <>
              <MethodBadge method={operation.method} />
              <code className="font-mono text-[14px] text-fd-foreground">{operation.path}</code>
            </>
          )}
          {operation.deprecated ? (
            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold uppercase text-amber-700 ring-1 ring-inset ring-amber-600/20">
              Deprecated
            </span>
          ) : null}
        </div>
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.02em] text-fd-foreground">{operation.summary}</h1>
        {isWebhook ? (
          <p className="text-[13px] text-fd-muted-foreground">
            {pickLocalizedText(lang, {
              zh: '由服务端主动推送的回调通知，需在你的服务实现接收端点。',
              zhHant: '由服務端主動推送的回調通知，需在你的服務實作接收端點。',
              en: 'A server-initiated callback. Implement a receiving endpoint in your service.',
            })}
          </p>
        ) : null}
      </header>

      {showColumns ? (
        <div className="xl:flex xl:items-start xl:gap-8">
          {main}
          {aside}
        </div>
      ) : (
        main
      )}
    </article>
  );
}
