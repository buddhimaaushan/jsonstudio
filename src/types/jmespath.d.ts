declare module 'jmespath' {
  const jmespath: {
    search(data: unknown, expression: string): unknown;
    compile(expression: string): (data: unknown) => unknown;
  };
  export default jmespath;
}
