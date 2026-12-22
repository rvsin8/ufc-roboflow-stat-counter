"""Run Fightcut with user-selected inputs. Invoke with --help for available commands."""

if __package__:
    from .fight import main
else:
    from fight import main


if __name__ == "__main__":
    main()
