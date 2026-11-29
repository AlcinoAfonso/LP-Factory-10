// components/features/account-switcher/AccountSwitcher.tsx
"use client";

import React from "react";
import { useAccountSwitcher } from "./useAccountSwitcher";
import { AccountSwitcherTrigger } from "./AccountSwitcherTrigger";
import { AccountSwitcherList } from "./AccountSwitcherList";

export function AccountSwitcher({ menuRow = false }: { menuRow?: boolean }) {
  const {
    // estado/controle
    open,
    toggleOpen,
    hideTrigger,

    // dados
    list,
    loading,
    error,
    refetch,

    // refs/posicionamento
    btnRef,
    popRef,
    itemRefs,
    pos,

    // ids
    menuId,
    btnId,

    // UX/A11y
    focusIndex,
    onMenuKeyDown,
    isDisabledAt,

    // ações
    handleSelect,
    handleCreate,
  } = useAccountSwitcher();

  // Não renderiza o switcher quando há 0 ou 1 conta
  if (hideTrigger || (menuRow && !open && !error && list.length <= 1)) return null;

  return (
    <div className={menuRow ? 'w-full' : 'relative inline-block text-left'} onKeyDown={onMenuKeyDown}>
      <AccountSwitcherTrigger
        open={open}
        onToggle={toggleOpen}
        btnRef={btnRef as React.RefObject<HTMLButtonElement>}
        id={btnId}
        label={menuRow ? 'Trocar de conta' : 'Trocar conta'}
        title={menuRow ? 'Trocar de conta' : undefined}
        className={menuRow ? 'min-h-11 !rounded-md text-left text-popover-foreground' : undefined}
      />

      <AccountSwitcherList
        list={list}
        focusIndex={focusIndex}
        itemRefs={itemRefs}
        loading={loading}
        error={error}
        isDisabledAt={isDisabledAt}
        onRetry={refetch}
        onSelect={handleSelect}
        onCreate={handleCreate}
        open={open}
        popRef={popRef as React.RefObject<HTMLDivElement>}
        pos={pos}
        menuId={menuId}
        labelledBy={btnId}
      />
    </div>
  );
}
