#!/usr/bin/env bash
# Publie le(s) commit(s) local(aux) sur main. Reprend les commits arrivés entretemps (rebase), réessaie,
# et ne laisse jamais un rebase raté à moitié (sinon les essais suivants échouent tous sans rien dire).
# Code de sortie 0 seulement si c'est vraiment publié ; sinon un avertissement (pas d'échec, pas de mail) :
# le prochain passage refera ce travail, car rien n'a été enregistré.
for i in 1 2 3 4 5; do
  if git pull --rebase -q origin main && git push -q origin HEAD:main; then exit 0; fi
  git rebase --abort 2>/dev/null || true
  sleep $((i * 4))
done
echo "::warning::Publication impossible après 5 essais (conflit avec un autre passage) : le prochain passage refera ce travail."
exit 1
