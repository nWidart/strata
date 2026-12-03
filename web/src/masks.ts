// Decoding the core's relationship masks (crates/strata-core/src/rules.rs): bit i is the i-th
// relationship type of the metamodel. The rules themselves stay in the core.
import type { Mask, Metamodel, RelationshipType } from './model';

/** The relationship types in a mask, in Archi's order. */
export const typesIn = (mask: Mask, mm: Metamodel): RelationshipType[] => mm.relationships.filter((_, i) => mask & (1 << i));

/** Every relationship type. */
export const allTypes = (mm: Metamodel): Mask => (1 << mm.relationships.length) - 1;
