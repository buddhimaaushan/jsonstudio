/** Shared generator for the built-in large sample (also used as a worker fallback). */
export function generateLargeDataset(): string {
  const first = ['Ada', 'Grace', 'Alan', 'Katherine', 'Edsger', 'Barbara', 'Donald', 'Margaret'];
  const last = ['Lovelace', 'Hopper', 'Turing', 'Johnson', 'Dijkstra', 'Liskov', 'Knuth', 'Hamilton'];
  const departments = ['Engineering', 'Design', 'Product', 'Marketing', 'Support', 'Finance'];
  const cities = ['Berlin', 'Lisbon', 'Kyoto', 'Toronto'];
  const rows = new Array(100000);
  for (let index = 0; index < rows.length; index++) {
    rows[index] = {
      id: index + 1,
      name: `${first[index % first.length]} ${last[(index * 7) % last.length]}`,
      email: `user${index + 1}@example.com`,
      department: departments[index % departments.length],
      active: index % 3 !== 0,
      score: Math.round(((index * 7919) % 10000) / 100),
      tags: ['a', 'b', 'c', 'd', 'e'].slice(0, (index % 5) + 1),
      address: { city: cities[index % cities.length], zip: String(10000 + index) },
    };
  }
  return JSON.stringify({ generated: 'locally in your browser', count: rows.length, records: rows });
}
