/**
 * Made-up menu used for testing and for the demo.
 * Everything is vegetarian: no meat, fish or eggs.
 * "Chilli paste" has no allergen information on purpose, to show the
 * "unknown" result.
 */
export const SAMPLE_ITEMS = [
  // Ingredients
  { summary: 'Peanut paste', labels: ['ingredient', 'allergen-peanuts'] },
  { summary: 'Soy sauce', labels: ['ingredient', 'allergen-soya', 'allergen-gluten'] },
  { summary: 'Coconut milk', labels: ['ingredient', 'allergen-none'] },
  { summary: 'Paneer', labels: ['ingredient', 'allergen-milk'] },
  { summary: 'Curd', labels: ['ingredient', 'allergen-milk'] },
  { summary: 'Rice', labels: ['ingredient', 'allergen-none'] },
  { summary: 'Salad leaves', labels: ['ingredient', 'allergen-none'] },
  { summary: 'Mixed vegetables', labels: ['ingredient', 'allergen-none'] },
  { summary: 'Wheat noodles', labels: ['ingredient', 'allergen-gluten'] },
  { summary: 'Chilli paste', labels: ['ingredient'] },

  // Sauces, made from other items
  { summary: 'Satay sauce', labels: ['sauce', 'contains-coconut-milk', 'contains-soy-sauce'] },
  { summary: 'Peanut dressing', labels: ['sauce', 'contains-peanut-paste'] },

  // Dishes
  { summary: 'Paneer satay', labels: ['dish', 'contains-paneer', 'contains-satay-sauce'] },
  {
    summary: 'Satay noodle bowl',
    labels: ['dish', 'contains-wheat-noodles', 'contains-satay-sauce', 'contains-mixed-vegetables'],
  },
  { summary: 'Garden salad', labels: ['dish', 'contains-salad-leaves', 'contains-peanut-dressing'] },
  { summary: 'Plain rice', labels: ['dish', 'contains-rice'] },
  { summary: 'Curd rice', labels: ['dish', 'contains-rice', 'contains-curd'] },
  {
    summary: 'Spicy paneer rice',
    labels: ['dish', 'contains-paneer', 'contains-rice', 'contains-chilli-paste'],
  },
];
