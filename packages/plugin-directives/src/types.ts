import type { SchemaTypes } from '@pothos/core';

export type DirectiveLocation =
  | 'ARGUMENT_DEFINITION'
  | 'ENUM_VALUE'
  | 'ENUM'
  | 'FIELD_DEFINITION'
  | 'INPUT_FIELD_DEFINITION'
  | 'INPUT_OBJECT'
  | 'INTERFACE'
  | 'OBJECT'
  | 'SCALAR'
  | 'SCHEMA'
  | 'UNION';

export type DirectiveList = { name: string; args?: object }[];

export type DirectivesFor<Types extends SchemaTypes, Location extends DirectiveLocation> = {
  [K in keyof Types['Directives']]: Location extends Types['Directives'][K]['locations']
    ? K
    : never;
}[keyof Types['Directives']];

export type Directives<Types extends SchemaTypes, Location extends DirectiveLocation> =
  | {
      [K in keyof Types['Directives']]: Location extends Types['Directives'][K]['locations']
        ? {
            name: K;
            args: Types['Directives'][K]['args'];
          }
        : never;
    }[keyof Types['Directives']][]
  | {
      [K in DirectivesFor<Types, Location>]?: Types['Directives'][K]['args'] & {};
    };

/** `Directives`, or an object with an array of args for directives that are repeated */
export type DirectivesOption<Types extends SchemaTypes, Location extends DirectiveLocation> =
  | Directives<Types, Location>
  | {
      [K in DirectivesFor<Types, Location>]?:
        | (Types['Directives'][K]['args'] & {})
        | (Types['Directives'][K]['args'] & {})[];
    };
