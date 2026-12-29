{{- define "betlocal.pod" -}}
automountServiceAccountToken: false
securityContext: { runAsNonRoot: true, runAsUser: 1000, seccompProfile: { type: RuntimeDefault } }
{{- end }}
{{- define "betlocal.container" -}}
image: {{ .Values.image }}
imagePullPolicy: IfNotPresent
securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: [ALL] } }
envFrom: [{ secretRef: { name: betlocal } }]
env:
  {{- range $k, $v := .Values.env }}
  - { name: {{ $k }}, value: {{ $v | quote }} }
  {{- end }}
{{- end }}
