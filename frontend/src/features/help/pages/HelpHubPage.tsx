import { Header } from "@/components/layout/Header";
import { HelpFeatureCard } from "@/features/help/components/HelpFeatureCard";

export function HelpHubPage() {
  return (
    <section>
      <Header title="Помощь" subtitle="Мы рядом на каждом этапе" />
      <div className="space-y-3">
        <HelpFeatureCard to="/support" title="Поддержка" description="Наша команда поможет решить любой вопрос" action="Написать в поддержку" feature="support" />
        <HelpFeatureCard to="/faq" title="Помощь и FAQ" description="База знаний, инструкции и ответы на популярные вопросы" action="Открыть FAQ" feature="faq" />
        <HelpFeatureCard to="/help-center/nutrition" title="Питание" description="Подбор продуктов, рецепты и планы питания" action="Открыть питание" feature="nutrition" />
      </div>
    </section>
  );
}
