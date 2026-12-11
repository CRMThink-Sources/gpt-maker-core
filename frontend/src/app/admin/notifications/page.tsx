'use client';

import { useState } from 'react';
import { Alert, PageHeader } from '@/components/ui';
import { BroadcastHistory } from './history';
import { NewBroadcast } from './new-broadcast';
import { NotificationRules } from './rules';

type Tab = 'new' | 'history' | 'rules';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'new', label: 'Nova campanha' },
  { id: 'history', label: 'Histórico' },
  { id: 'rules', label: 'Avisos automáticos' },
];

/** Notificações em massa (spec backoffice-broadcast-notifications): compor, disparar e acompanhar. */
export default function AdminNotificationsPage() {
  const [tab, setTab] = useState<Tab>('new');
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Notificações"
        description="Envie um aviso aos administradores de um ou mais portais pelo Bitrix24."
      />
      <nav aria-label="Seções" className="mb-5 flex gap-1 border-b border-zinc-200">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => {
              setTab(id);
              if (id === 'new') setNotice(null);
            }}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
              tab === id
                ? 'border-brand-600 text-brand-700'
                : 'border-transparent text-zinc-500 hover:text-zinc-800'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>
      {notice && (
        <Alert tone="success" className="mb-4">
          {notice}
        </Alert>
      )}
      {tab === 'new' ? (
        <NewBroadcast
          onSent={(message) => {
            setNotice(message);
            setTab('history');
          }}
        />
      ) : tab === 'history' ? (
        <BroadcastHistory />
      ) : (
        <NotificationRules />
      )}
    </>
  );
}
