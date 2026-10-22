/**
 * Minimal typings for react-test-renderer (the @types package is not
 * installed and the registry tree currently has unresolvable peer
 * conflicts, so installing it is not an option right now).
 */
declare module 'react-test-renderer' {
  import * as React from 'react';

  export interface ReactTestInstance {
    readonly props: any;
    readonly children: Array<ReactTestInstance | string>;
    findAllByType(type: any): ReactTestInstance[];
    findAll(predicate: (node: ReactTestInstance) => boolean): ReactTestInstance[];
    findByType(type: any): ReactTestInstance;
    findByProps(props: any): ReactTestInstance;
  }

  export interface ReactTestRenderer {
    readonly root: ReactTestInstance;
    toJSON(): unknown;
    unmount(): void;
  }

  export function create(element: React.ReactElement): ReactTestRenderer;
  export function act(callback: () => void | Promise<void>): void;
}
