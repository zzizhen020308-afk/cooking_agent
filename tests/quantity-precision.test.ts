import test from 'node:test';
import assert from 'node:assert/strict';
import { RECIPES, ingredientsFor, type Recipe } from '../lib/kitchen/catalog.ts';
import {
  requirementsFor,
  scaledIngredientAmount,
  createPlanWithImports,
  createPlan,
} from '../lib/kitchen/engine.ts';
import { answerCookingQuestion } from '../lib/kitchen/advisor.ts';
import { buildMealContext, parseAdviceRequest } from '../lib/advice/prompt.ts';
import { searchEnglishRecipes } from '../lib/kitchen/english-recipes.ts';
import { sourceDraftFromCandidate } from '../lib/kitchen/source-draft.ts';
import { recipeFromDraft } from '../lib/kitchen/import-recipe.ts';

test('measured ingredients retain up to four decimals while whole items round upwards', () => {
  assert.equal(scaledIngredientAmount(0.25, 3, 'g'), 0.375);
  assert.equal(scaledIngredientAmount(0.25, 3, 'ml'), 0.375);
  assert.equal(scaledIngredientAmount(0.123456, 2, 'g'), 0.1235);
  assert.equal(scaledIngredientAmount(3, 3, '个'), 5);
  assert.equal(scaledIngredientAmount(300, 2, 'g'), 300);
});

test('measured shared ingredients are combined before rounding, with whole items rounded per recipe', () => {
  const recipe = (id: string): Recipe => ({
    ...RECIPES[0],
    id,
    ingredients: [
      { id: 'external-spice', amount: 0.00003 },
      { id: 'external-extract', amount: 0.125 },
      { id: 'egg', amount: 3 },
    ],
    ingredientDefinitions: {
      'external-spice': {
        id: 'external-spice',
        name: '测试香料',
        unit: 'g',
        category: '调味',
        icon: '◦',
      },
      'external-extract': {
        id: 'external-extract',
        name: '测试香料液',
        unit: 'ml',
        category: '调味',
        icon: '◦',
      },
    },
  });
  const recipes = [recipe('precision-a'), recipe('precision-b')],
    requirements = requirementsFor(
      recipes.map((r) => r.id),
      3,
      recipes,
    );
  assert.equal(requirements.find((i) => i.id === 'external-spice')?.amount, 0.0001);
  assert.equal(requirements.find((i) => i.id === 'external-extract')?.amount, 0.375);
  assert.equal(requirements.find((i) => i.id === 'egg')?.amount, 10);
});

test('a reviewed 0.5g pepper amount for four people becomes 0.375g for three across plan, shopping and advice', () => {
  const candidate = searchEnglishRecipes('奶油菠菜').candidates[0],
    prepared = sourceDraftFromCandidate(candidate, '奶油菠菜');
  // Explicit reviewer quantities; the English source leaves these seasonings to taste.
  const reviewed = {
    ...prepared.draft,
    ingredients: prepared.draft.ingredients.map((i) =>
      i.name === '盐'
        ? { ...i, amount: '2', unit: 'g' as const }
        : i.name === '黑胡椒'
          ? { ...i, amount: '0.5', unit: 'g' as const }
          : i,
    ),
    confirmed: true,
  };
  const recipe = recipeFromDraft(reviewed),
    plan = createPlanWithImports(
      { request: '奶油菠菜、番茄炒蛋', servings: 3, budget: 10000, pantry: [], burners: 2 },
      [recipe],
      1000,
    );
  const definitions = ingredientsFor(plan.recipes),
    pepperId = Object.values(definitions).find((i) => i.name === '黑胡椒')!.id;
  assert.equal(plan.requirements.find((i) => i.id === pepperId)?.amount, 0.375);
  assert.equal(plan.shopping.lines.find((i) => i.ingredientId === pepperId)?.required, 0.375);
  assert.equal(
    scaledIngredientAmount(
      recipe.ingredients.find((i) => i.id === pepperId)!.amount,
      3,
      definitions[pepperId].unit,
    ),
    0.375,
  );
  const context = { plan, progress: {}, now: 1000 };
  const amount = answerCookingQuestion('奶油菠菜需要多少黑胡椒？', context);
  assert.equal(amount.topic, 'amount');
  assert.match(amount.paragraphs.join(''), /共 0\.375g/);
  const shopping = answerCookingQuestion('食材清单', context);
  assert.match(shopping.paragraphs.join(''), /黑胡椒 0\.375g/);
  const restored = createPlan(plan.input, plan.createdAt, JSON.parse(JSON.stringify(plan.recipes)));
  assert.equal(restored.requirements.find((i) => i.id === pepperId)?.amount, 0.375);
  const meal = buildMealContext(restored, {}, context.now);
  const followUp = parseAdviceRequest({
    question: '奶油菠菜需要多少黑胡椒？',
    meal,
    history: [{ question: '食材清单', answer: shopping.paragraphs.join('') }],
    followUp: true,
  });
  assert.ok(followUp?.meal.dishes[0].ingredients.includes('黑胡椒 0.375g'));
});
