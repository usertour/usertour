import { useId } from 'react';
import { ColorControl } from './color-field';

export interface TripleColorFieldProps {
  paths: [string, string, string];
  labels: [string, string, string];
  allowAuto?: [boolean, boolean, boolean];
}

const cellRadius = ['rounded-r-none', 'rounded-none', 'rounded-l-none'];

export function TripleColorField({ paths, labels, allowAuto }: TripleColorFieldProps) {
  const prefix = useId();
  return (
    <div className="flex w-full">
      {paths.map((path, index) => {
        const id = `${prefix}-${index}`;
        return (
          <div key={path} className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor={id} className="text-sm font-medium leading-none">
              {labels[index]}
            </label>
            <ColorControl
              id={id}
              path={path}
              allowAuto={allowAuto?.[index]}
              className={cellRadius[index]}
            />
          </div>
        );
      })}
    </div>
  );
}
