/** The malm lockup as Figma draws it: a 32px box holding the inset mark, then "malm" at 26.37px. */
export const AuthLogo = () => (
  <div className="flex items-center gap-2.5">
    <svg aria-hidden className="size-8" fill="none" viewBox="0 0 32 32">
      <path
        className="fill-primary"
        d="M3 9C3 7.4087 3.63214 5.88258 4.75736 4.75736C5.88258 3.63214 7.4087 3 9 3H23C24.5913 3 26.1174 3.63214 27.2426 4.75736C28.3679 5.88258 29 7.4087 29 9V14.4H22.2C20.2 14.4 19.6 15.2 20.1 16.5C20.6 17.8 20.1 21.4 16 21.4C11.9 21.4 11.4 17.8 11.9 16.5C12.4 15.2 11.8 14.4 9.8 14.4H3V9Z"
      />
      <path
        className="fill-foreground"
        d="M3 16.8H8.6C10.2 16.8 10.2 17.8 10.1 18.8C10 21.8 12.6 23.8 16 23.8C19.4 23.8 22 21.8 21.9 18.8C21.8 17.8 21.8 16.8 23.4 16.8H29V23C29 24.5913 28.3679 26.1174 27.2426 27.2426C26.1174 28.3679 24.5913 29 23 29H9C7.4087 29 5.88258 28.3679 4.75736 27.2426C3.63214 26.1174 3 24.5913 3 23V16.8Z"
      />
    </svg>
    <p className="tracking-logo-wordmark font-wordmark text-logo leading-logo font-logo text-paper-foreground">
      malm
    </p>
  </div>
);
