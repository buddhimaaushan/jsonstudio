import type { JsonValue } from './types';
import { generateLargeDataset } from './generateLargeSample';

export interface SampleDoc {
  id: string;
  name: string;
  description: string;
  size: 'small' | 'medium' | 'large';
  load: () => string;
}

const pretty = (value: unknown) => JSON.stringify(value, null, 2);

const catalog: JsonValue = {
  store: {
    name: 'JSON Studio Bookstore',
    open: true,
    address: {
      street: '221B Baker Street',
      city: 'London',
      zip: 'NW1 6XE',
      coordinates: { lat: 51.5237, lng: -0.1585 },
    },
    tags: ['books', 'fiction', 'technical'],
    book: [
      {
        category: 'reference',
        author: 'Nigel Rees',
        title: 'Sayings of the Century',
        price: 8.95,
        inStock: true,
        rating: 4.5,
      },
      {
        category: 'fiction',
        author: 'Evelyn Waugh',
        title: 'Sword of Honour',
        price: 12.99,
        inStock: false,
        rating: 4.1,
      },
      {
        category: 'fiction',
        author: 'Herman Melville',
        title: 'Moby Dick',
        isbn: '0-553-21311-3',
        price: 8.99,
        inStock: true,
        rating: 4.7,
      },
    ],
    bicycle: { color: 'red', price: 19.95, gears: 11, electric: false },
  },
  expensive: 10,
};

const employees: JsonValue = Array.from({ length: 48 }, (_, index) => ({
  id: index + 1,
  name: ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson', 'Edsger Dijkstra'][index % 5] + (index > 4 ? ` #${index + 1}` : ''),
  department: ['Engineering', 'Design', 'Product', 'Marketing', 'Support'][index % 5],
  role: ['Engineer', 'Senior Engineer', 'Lead', 'Manager', 'Analyst'][index % 5],
  active: index % 7 !== 0,
  salary: 62000 + (index * 1371) % 90000,
  hired: `201${index % 10}-0${(index % 9) + 1}-15`,
  skills: ['typescript', 'json', 'react', 'sql'].slice(0, (index % 4) + 1),
}));

const config: JsonValue = {
  name: 'json-studio',
  version: '1.0.0',
  private: true,
  scripts: {
    dev: 'vite',
    build: 'tsc --noEmit && vite build',
    test: 'vitest run',
  },
  dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0', zustand: '^5.0.0' },
  logo:
    'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iOCIgZmlsbD0iIzgxOGNmOCIvPjwvc3ZnPg==',
  releaseNotes: 'This release adds a fully client-side JSON studio.\nIt supports multiple views, huge documents and tabs.\n\nEverything stays in your browser.',
  features: [
    { id: 'tree', title: 'Tree view', enabled: true },
    { id: 'form', title: 'Form view', enabled: true },
    { id: 'table', title: 'Table view', enabled: true },
  ],
  limits: { maxFileSize: 104857600, maxDepth: null, beta: false },
};

const broken = `{
  // A configuration with a few mistakes that "Repair" can fix
  'name': 'json-studio',
  version: "1.0.0",
  features: ['tree', 'form', 'table',],
  limits: { maxFileSize: 104857600, beta: None, },
  ratio: 0.5,
}`;

function largeDataset(): string {
  return generateLargeDataset();
}

function deepNesting(): string {
  let value: JsonValue = { leaf: true };
  for (let i = 0; i < 500; i++) value = { [`level${500 - i}`]: [value, { note: 'nested' }] };
  return pretty(value);
}

export const samples: SampleDoc[] = [
  { id: 'store', name: 'bookstore.json', description: 'Nested store catalog with arrays, objects and mixed types.', size: 'small', load: () => pretty(catalog) },
  { id: 'employees', name: 'employees.json', description: '48 employee records – great for the Table view.', size: 'small', load: () => pretty(employees) },
  { id: 'config', name: 'package.json', description: 'Package manifest with long and multi-line strings.', size: 'small', load: () => pretty(config) },
  { id: 'broken', name: 'broken.json', description: 'Contains comments, single quotes and trailing commas – try Repair.', size: 'small', load: () => broken },
  { id: 'deep', name: 'deep-nesting.json', description: '500 nested levels with alternating objects and arrays.', size: 'small', load: deepNesting },
  { id: 'large', name: 'large-dataset.json', description: '100,000 generated records (~12 MB) to showcase performance.', size: 'large', load: largeDataset },
];

export function getSample(id: string): SampleDoc | undefined {
  return samples.find((sample) => sample.id === id);
}
