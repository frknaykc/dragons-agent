import { Button } from "../src/components/ui/button.js";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../src/components/ui/collapsible.js";
import { Field, FieldLabel } from "../src/components/ui/field.js";
import { Input } from "../src/components/ui/input.js";

export function PairForm() {
  return <form><Field><FieldLabel htmlFor="code">One-time code from Dragons Desktop</FieldLabel>
    <Input id="code" type="password" autoComplete="off" spellCheck={false} minLength={32} maxLength={32} required pattern="[0-9a-f]{32}" />
  </Field><Button type="submit">Pair</Button></form>;
}

export function PairDiagnostic() {
  return <Collapsible><CollapsibleTrigger asChild aria-controls="diagnostic-body">
    <Button variant="outline" type="button">Connection diagnostic (optional)</Button>
  </CollapsibleTrigger><CollapsibleContent id="diagnostic-body" forceMount><PairForm /></CollapsibleContent></Collapsible>;
}
