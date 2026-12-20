'use client';
import { useState } from 'react';
import Input from '@quilla-design/ui/Input';
import Icon from '@quilla-design/ui/Icon';

// Input de contraseña con el botón de mostrar/ocultar.
export default function PasswordField({ autoComplete = 'current-password', ...props }) {
    const [visible, setVisible] = useState(false);

    return (
        <Input
            type={visible ? 'text' : 'password'}
            autoComplete={autoComplete}
            {...props}
            trailing={
                <button
                    type="button"
                    onClick={() => setVisible((shown) => !shown)}
                    aria-label={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="mott-text-link inline-flex min-h-11 w-7 items-center justify-center"
                >
                    <Icon name={visible ? 'visibility_off' : 'visibility'} size="md" filled={false} />
                </button>
            }
        />
    );
}
