import { expect, it } from "vitest";

import { matchesExerciseQuery } from "./exerciseSearch";

it("searches exercise name, muscle, equipment, description and technique consistently", () => {
  const exercise = {
    name_ru: "Жим лёжа",
    muscle_group: "грудь",
    equipment: "штанга",
    description: "Наклонная скамья",
    technique: "Сведите лопатки",
  };
  for (const query of [" жим   лежа ", "грудь", "штанга", "наклонная", "лопатки", ""]) {
    expect(matchesExerciseQuery(exercise, query), query).toBe(true);
  }
  expect(matchesExerciseQuery(exercise, "%")).toBe(false);
  expect(matchesExerciseQuery(exercise, "гантели")).toBe(false);
});
