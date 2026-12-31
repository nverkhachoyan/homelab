import { type Setpoint, Stepper } from "../../../client/sdk";

export function TargetStepper(props: { setpoint: Setpoint; disabled: boolean }) {
  return (
    <Stepper {...props} lessLabel="Cooler" moreLabel="Warmer" format={(value) => `${value}°`} />
  );
}
