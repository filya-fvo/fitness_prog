import { Link } from "react-router-dom";

import { Header } from "@/components/layout/Header";
import { HelpFeatureCard } from "@/features/help/components/HelpFeatureCard";

export function HelpHubPage() {
  return (
    <section>
      <Header title="Помощь" subtitle="Мы рядом на каждом этапе" />
      <div className="space-y-3">
        <HelpFeatureCard to="/support" title="Поддержка" description="Наша команда поможет решить любой вопрос" action="Написать в поддержку" feature="support" />
        <HelpFeatureCard to="/faq" title="Помощь и FAQ" description="База знаний, инструкции и ответы на популярные вопросы" action="Открыть FAQ" feature="faq" />
        <Link to="/help-center/nutrition" className="app-card flex min-h-11 items-center justify-between gap-3 p-4">
          <span>
            <span className="block text-lg font-bold">Питание</span>
            <span className="block text-sm text-tg-hint">Подбор продуктов, рецепты и меню на день</span>
          </span>
          <span className="shrink-0 text-tg-link" aria-hidden="true">→</span>
        </Link>
      </div>
    </section>
  );
}
