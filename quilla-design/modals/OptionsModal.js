'use client';
import { useRef, useState } from 'react';
import { cn } from '@quilla-design/utils/cn';
import Modal from '@quilla-design/modals/Modal';
import ThemeModal from '@quilla-design/modals/ThemeModal';
import LogoutModal from '@quilla-design/modals/LogoutModal';
import Icon from '@quilla-design/ui/Icon';
import { AnchoredAnimation, anchoredAnimation } from '@quilla-design/animations/modalAnimation';
import { pressHandlers } from '@quilla-design/animations/motion';

// Apariencia se apoya sobre el menú entero; la confirmación de salir, sobre su propia fila.
const OVER_MENU_ANIMATION = new AnchoredAnimation({ anchor: 'panel', align: 'edge' });
const OVER_ROW_ANIMATION = new AnchoredAnimation({ anchor: 'panel', align: 'row' });

export default function OptionsModal({ open, onClose, triggerRef }) {
    const [appearanceOpen, setAppearanceOpen] = useState(false);
    const [logoutOpen, setLogoutOpen] = useState(false);
    const appearanceRef = useRef(null);
    const logoutRef = useRef(null);
    const options = [
        { id: 'appearance', icon: 'palette', label: 'Apariencia', ref: appearanceRef, onClick: () => setAppearanceOpen(true) },
        { id: 'logout', icon: 'logout', label: 'Cerrar Sesión', danger: true, ref: logoutRef, onClick: () => setLogoutOpen(true) },
    ];

    return (
        <Modal
            open={open}
            onClose={onClose}
            triggerRef={triggerRef}
            animation={anchoredAnimation}
            className="w-[18rem] rounded-[32px]"
        >
            <div className="flex flex-col gap-page" role="menu">
                <h2 className="type-headline-md type-emphasis px-5" style={{ color: 'var(--color-text)' }}>
                    Opciones
                </h2>

                <div className="flex flex-col gap-tight">
                    {options.map((option) => (
                        <button
                            key={option.id}
                            ref={option.ref}
                            type="button"
                            role="menuitem"
                            onClick={option.onClick}
                            className={cn('mott-menu-row', option.danger ? 'text-danger' : 'text-text')}
                            {...pressHandlers()}
                        >
                            <span className={cn('flex', option.danger ? 'text-danger' : 'text-text-muted')}>
                                <Icon name={option.icon} />
                            </span>
                            <span>{option.label}</span>
                        </button>
                    ))}
                </div>
            </div>

            <ThemeModal open={appearanceOpen} onClose={() => setAppearanceOpen(false)} triggerRef={appearanceRef} animation={OVER_MENU_ANIMATION} />
            <LogoutModal
                open={logoutOpen}
                onClose={() => setLogoutOpen(false)}
                triggerRef={logoutRef}
                animation={OVER_ROW_ANIMATION}
                onLoggedOut={onClose}
            />
        </Modal>
    );
}
